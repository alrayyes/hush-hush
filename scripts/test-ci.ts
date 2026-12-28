// Tests the pipeline's own wiring: which CI jobs run for a change, whether the
// pre-push hook runs the same ones, and the structural rules a stale list
// breaks quietly. Run with `bun run test:ci`; CI and the pre-push hook both do.
//
// rules/ci.md: "A job's real inputs are wider than its name ... give the
// filter a test with one case per path". A filter written from a job's name
// skips a job that could fail, and nothing else notices until it does.
//
// Nothing here is a copy of the workflow: which filters gate which job is read
// from each job's `if:`, and the filters from the `changes` job itself, so
// this can't drift from what it checks.

import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import picomatch from "picomatch";

type Workflow = {
	on?: { pull_request?: { paths?: string[] } };
	jobs: Record<
		string,
		{
			if?: string;
			needs?: string | string[];
			steps?: {
				id?: string;
				if?: string;
				uses?: string;
				run?: string;
				with?: Record<string, string>;
			}[];
		}
	>;
};

const failures: string[] = [];
const fail = (message: string) => failures.push(message);

const read = (path: string) => Bun.file(path).text();
const yaml = async (path: string) =>
	Bun.YAML.parse(await read(path)) as Workflow;

const ci = await yaml(".github/workflows/ci.yml");
const prose = await yaml(".github/workflows/prose.yml");

// dorny/paths-filter matches with picomatch ^2.3.1 and `dot: true`, one pattern
// at a time, OR-ed together. Use the same library and options so a case here
// means what it means in CI.
const filterStep = ci.jobs.changes.steps?.find((s) => s.id === "filter");
if (!filterStep?.with?.filters)
	throw new Error("ci.yml's `changes` job has no filters to test");
const filters = Bun.YAML.parse(filterStep.with.filters) as Record<
	string,
	string[]
>;
const matchesAny = (patterns: string[], path: string) =>
	patterns.some((pattern) => picomatch(pattern, { dot: true })(path));
const filterMatches = (name: string, path: string) =>
	matchesAny(filters[name] ?? [], path);

// A job that gates on `needs.changes.outputs.<filter> == 'true'` runs when any
// of its filters matches. Read that from the workflow instead of restating it.
const gatedBy = (expression: string) =>
	[...expression.matchAll(/needs\.changes\.outputs\.([a-z-]+) == 'true'/g)].map(
		(m) => m[1],
	);
const filteredJobs: Record<string, string[]> = {};
for (const [name, job] of Object.entries(ci.jobs)) {
	const used = job.if ? gatedBy(job.if) : [];
	if (used.length > 0) filteredJobs[name] = used;
}
const jobsThatRun = (path: string) =>
	Object.entries(filteredJobs)
		.filter(([, used]) => used.some((filter) => filterMatches(filter, path)))
		.map(([name]) => name)
		.sort();

// ---- The race detector runs without coverage -------------------------------

// Atomic coverage counters look like synchronization to the race detector, so a
// -race run that also collects coverage misses races.
const testRuns = (ci.jobs.test.steps ?? []).map((s) => s.run ?? "");
const hasRace = (run: string) => /\s-race(\s|$)/.test(run);
if (!testRuns.some(hasRace)) fail("ci.yml: the test job has no -race run");
if (testRuns.some((run) => hasRace(run) && run.includes("-cover")))
	fail("ci.yml: the -race run collects coverage, which hides races");
if (
	!testRuns.some(
		(run) => !hasRace(run) && run.includes("-coverprofile=coverage.out"),
	)
)
	fail("ci.yml: no run without -race writes coverage.out");

// ---- 1. One case per path: which CI jobs run -------------------------------

// advisories is the dependency audit's pull request gate. govulncheck reports
// only what the code can reach, so Go source counts as a dependency change.
const GO = ["advisories", "build", "gomod", "lint", "pact", "test"];
const cases: [path: string, expected: string[]][] = [
	[
		"internal/api/create.go",
		[...GO, "container-integration", "e2e", "lighthouse"],
	],
	["main.go", [...GO, "container-integration"]],
	// Go tests read testdata/, including the fuzz corpus a crasher is committed to.
	[
		"internal/api/testdata/fuzz/FuzzValidateAgeCiphertext/seed1",
		[...GO, "container-integration", "e2e", "lighthouse"],
	],
	["go.mod", [...GO, "container-integration", "ci-config"]],
	["go.sum", [...GO, "container-integration"]],
	[".golangci.yml", [...GO, "container-integration", "prose"]],
	[
		"api/openapi.yaml",
		[
			...GO,
			"container-integration",
			"e2e",
			"lighthouse",
			"web",
			"api",
			"prose",
		],
	],
	[
		"cmd/hush-hush/web/src/app.css",
		["web", "e2e", "lighthouse", "container-integration"],
	],
	// The web app's own lockfile is audited by the advisories gate too (the root
	// bun.lock is not the one the embedded front end ships with).
	[
		"cmd/hush-hush/web/bun.lock",
		["advisories", "web", "e2e", "lighthouse", "container-integration"],
	],
	[
		"cmd/hush-hush/web/package.json",
		[
			"advisories",
			"web",
			"e2e",
			"lighthouse",
			"container-integration",
			"package-json",
		],
	],
	[
		"cmd/hush-hush/web/build/index.html",
		[...GO, "web", "e2e", "lighthouse", "container-integration"],
	],
	[
		"pacts/hush-hush-cli-hush-hush-server.json",
		[...GO, "container-integration"],
	],
	["integration/container_test.go", [...GO, "container-integration"]],
	["README.md", ["prose"]],
	["CONTRIBUTING.md", ["prose", "ci-config"]],
	["CHANGELOG.md", ["web", "prose"]],
	["LICENSE", ["web"]],
	["Dockerfile", ["dockerfile", "container-integration", "ci-config"]],
	[
		"Dockerfile.release",
		["dockerfile", "goreleaser", "container-integration", "ci-config"],
	],
	// .dockerignore decides what the image build sees, so the integration test that
	// builds it has to run too.
	[".dockerignore", ["dockerfile", "container-integration"]],
	[".hadolint.yaml", ["dockerfile", "container-integration", "prose"]],
	[".goreleaser.yml", ["goreleaser", "prose"]],
	["compose.yaml", ["container-integration", "prose"]],
	[
		"package.json",
		["web", "prose", "api", "package-json", "advisories", "ci-config"],
	],
	["bun.lock", ["web", "prose", "api", "advisories", "ci-config"]],
	["redocly.yaml", ["api", "prose"]],
	[".spectral.yaml", ["api", "prose"]],
	["docs/api/index.html", ["api"]],
	[".markdownlint-cli2.yaml", ["prose"]],
	// Its package pins are checked under `bun run test:ci` too.
	[".vale.ini", ["prose", "ci-config"]],
	["styles/config/vocabularies/House/accept.txt", ["prose"]],
	// Biome reads .editorconfig, so the prose job's result can change with it.
	[".editorconfig", ["prose"]],
	// ltex runs in prose.yml, not here, so ci.yml has nothing to run for it.
	[".ltex.json", []],
	// Editing the pipeline's own config runs what it configures.
	[
		".github/workflows/ci.yml",
		[
			...GO,
			"container-integration",
			"e2e",
			"lighthouse",
			"web",
			"api",
			"dockerfile",
			"goreleaser",
			"package-json",
			"prose",
			"ci-config",
		],
	],
	// Hook config is yaml, so Biome covers it, and nothing else in ci.yml reads it.
	["lefthook.yml", ["prose", "ci-config"]],
	["scripts/test-ci.ts", ["ci-config", "prose"]],
	// The reports assembly script and its test run under `bun run test:ci`.
	["scripts/build-reports.sh", ["ci-config"]],
	["scripts/test-build-reports.sh", ["ci-config"]],
	["scripts/lint-prose.sh", ["ci-config"]],
	// The wrapper every hook tool runs through, and its test, which `test:ci`
	// runs. A change to either can break any job that calls it.
	[
		"scripts/hook-tool.sh",
		[...GO, "container-integration", "dockerfile", "goreleaser", "ci-config"],
	],
	["scripts/test-hook-tool.sh", ["ci-config"]],
	// The commit lint and its test, which `test:ci` runs against the real configs.
	["scripts/lint-commits.sh", ["ci-config"]],
	["scripts/test-lint-commits.sh", ["ci-config"]],
	[".commitlintrc.json", ["ci-config"]],
	[".commitlintrc.dependabot.json", ["ci-config"]],
	["scripts/check-image-pins.sh", ["ci-config"]],
	["scripts/test-check-image-pins.sh", ["ci-config"]],
	["scripts/secret-scan-push.sh", ["ci-config"]],
	["scripts/test-secret-scan-push.sh", ["ci-config"]],
	// One pin file per tool image. A bump runs the job that image runs, and the
	// pipeline-wiring test, which reads the pins.
	["docker/golang/Dockerfile", [...GO, "container-integration", "ci-config"]],
	[
		"docker/golangci-lint/Dockerfile",
		[...GO, "container-integration", "ci-config"],
	],
	[
		"docker/hadolint/Dockerfile",
		["dockerfile", "container-integration", "ci-config"],
	],
	["docker/goreleaser/Dockerfile", ["goreleaser", "ci-config"]],
	// Vale and ltex run in prose.yml, whose own `paths:` filter covers their pins.
	["docker/vale/Dockerfile", ["ci-config"]],
	["docker/ltex/Dockerfile", ["ci-config"]],
	// gitleaks.yml is never filtered, so ci.yml has nothing to run for it.
	["docker/gitleaks/Dockerfile", ["ci-config"]],
];

for (const [path, expected] of cases) {
	const got = jobsThatRun(path);
	const want = [...expected].sort();
	if (JSON.stringify(got) !== JSON.stringify(want)) {
		const missing = want.filter((j) => !got.includes(j));
		const extra = got.filter((j) => !want.includes(j));
		fail(
			`ci.yml filters: ${path}` +
				(missing.length
					? `\n    should run but doesn't: ${missing.join(", ")}`
					: "") +
				(extra.length ? `\n    runs but shouldn't: ${extra.join(", ")}` : ""),
		);
	}
}

// ---- 2. The pre-push hook runs the same jobs --------------------------------

// Which ci.yml job each hook job is the local half of. vale and mechanics run
// in prose.yml, not ci.yml; the ci.yml prose filter is the one they mirror.
const hookToCi: Record<string, string> = {
	"golangci-lint fmt": "lint",
	"golangci-lint run": "lint",
	test: "test",
	gomod: "gomod",
	"web-check": "web",
	"web-lint": "web",
	"web-lint-tailwind": "web",
	"web-knip": "web",
	"web-api-types": "web",
	biome: "prose",
	markdownlint: "prose",
	vale: "prose",
	mechanics: "prose",
	redocly: "api",
	spectral: "api",
	"sort-package-json": "package-json",
	"container-integration": "container-integration",
	"ci-config": "ci-config",
	// The step sits in `changes`, which no filter gates.
	"bump-go-test": "changes",
	semgrep: "semgrep",
	goreleaser: "goreleaser",
};

// Scanned on every push, as gitleaks.yml is never filtered.
const ungated = new Set(["gitleaks"]);

// The one deliberate difference: a change to lefthook.yml itself runs every
// hook job locally, as the pre-push globs say, though CI has nothing to run.
const hook = Bun.YAML.parse(await read("lefthook.yml")) as {
	"pre-push": { jobs: { name: string }[] };
};
const hookJobs = hook["pre-push"].jobs.map((j) => j.name);
for (const name of hookJobs) {
	if (!(name in hookToCi) && !ungated.has(name)) {
		fail(
			`lefthook.yml: pre-push job "${name}" isn't mapped to a ci.yml job in scripts/test-ci.ts`,
		);
	}
}

// Run the real lefthook with each job's command swapped for an echo, one
// pretend push per path, so the hook's own glob matcher decides.
const echoConfig = Bun.YAML.parse(await read("lefthook.yml")) as Record<
	string,
	unknown
>;
delete echoConfig.output;
const echoJobs = (
	echoConfig["pre-push"] as {
		jobs: { name: string; run?: string; root?: string }[];
	}
).jobs;
for (const job of echoJobs) {
	job.run = `echo RAN:${job.name}`;
	delete job.root;
}
const echoPath = join(tmpdir(), `lefthook-echo-${process.pid}.yml`);
await Bun.write(
	echoPath,
	Bun.YAML.stringify({ "pre-push": echoConfig["pre-push"] }),
);

const hookJobsThatRun = (path: string) => {
	const result = Bun.spawnSync(
		["bunx", "lefthook", "run", "pre-push", "--file", path],
		{
			env: { ...process.env, LEFTHOOK_CONFIG: echoPath },
		},
	);
	const out =
		new TextDecoder().decode(result.stdout) +
		new TextDecoder().decode(result.stderr);
	return [...out.matchAll(/RAN:([^\n\r]+)/g)].map((m) => m[1].trim()).sort();
};

for (const [path] of cases) {
	const ciRuns = new Set(jobsThatRun(path));
	const expected =
		path === "lefthook.yml"
			? [...hookJobs]
			: hookJobs.filter((name) => {
					if (ungated.has(name)) return true;
					const job = hookToCi[name] ?? name;
					// A CI job with no filter runs on every path, so its hook does.
					const always = job in ci.jobs && !(job in filteredJobs);
					return always || ciRuns.has(job);
				});
	const got = hookJobsThatRun(path);
	const want = [...new Set(expected)].sort();
	if (JSON.stringify(got) !== JSON.stringify(want)) {
		const missing = want.filter((j) => !got.includes(j));
		const extra = got.filter((j) => !want.includes(j));
		fail(
			`pre-push hook vs ci.yml: ${path}` +
				(missing.length
					? `\n    CI would run these, the hook doesn't: ${missing.join(", ")}`
					: "") +
				(extra.length
					? `\n    the hook runs these, CI wouldn't: ${extra.join(", ")}`
					: ""),
		);
	}
}

// ---- 3. prose.yml's own filter covers the scripts it runs -------------------

// prose.yml is gated with workflow-level `paths:`, so a script it runs and the
// filter doesn't list can change without the check running.
const proseFilter = prose.on?.pull_request?.paths ?? [];
for (const input of [
	"scripts/lint-prose.sh",
	"scripts/lint-mechanics.sh",
	"scripts/vale.sh",
	"scripts/hook-tool.sh",
	"docker/vale/Dockerfile",
	"docker/ltex/Dockerfile",
	".github/workflows/prose.yml",
	".vale.ini",
	".ltex.json",
	"styles/House/anything.yml",
	"README.md",
]) {
	if (!matchesAny(proseFilter, input))
		fail(`prose.yml paths: doesn't list ${input}, which its jobs read`);
}

// ---- 4. Lists that go stale without anyone noticing -------------------------

const allJobs = Object.keys(ci.jobs);
const asList = (needs: string | string[] | undefined) =>
	typeof needs === "string" ? [needs] : (needs ?? []);
const sameSet = (a: string[], b: string[]) =>
	JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// A deploy waits for every other job (rules/ci.md). all-green can't be one of
// them, since it waits on jobs the deploy also waits on.
const pagesWants = allJobs.filter((j) => !["pages", "all-green"].includes(j));
if (!sameSet(asList(ci.jobs.pages?.needs), pagesWants)) {
	fail(
		`ci.yml: pages.needs should be every other job: ${pagesWants.join(", ")}`,
	);
}

// Each attempt of `pages` uploads an artifact, and they pile up on the run. The
// deploy refuses two with one name, so the name has to differ per attempt and
// the deploy has to ask for the one this attempt uploaded.
const pageStep = (action: string) =>
	ci.jobs.pages?.steps?.find((s) => s.uses?.startsWith(`actions/${action}@`));
const uploaded = pageStep("upload-pages-artifact")?.with?.name;
const deployed = pageStep("deploy-pages")?.with?.artifact_name;
if (!uploaded?.includes("${{ github.run_attempt }}"))
	fail("ci.yml: the pages artifact's name needs ${{ github.run_attempt }}");
if (uploaded !== deployed)
	fail(
		`ci.yml: pages uploads ${uploaded ?? "github-pages"} but deploys ${deployed ?? "github-pages"}`,
	);

// The artifact listing can lag the upload, and the deploy fetches it once, so
// a step between them has to wait until the list shows the artifact (#1333).
// Listing a run's artifacts needs `actions: read`.
const pageSteps = ci.jobs.pages?.steps ?? [];
const uploadAt = pageSteps.findIndex((s) =>
	s.uses?.startsWith("actions/upload-pages-artifact@"),
);
const deployAt = pageSteps.findIndex((s) =>
	s.uses?.startsWith("actions/deploy-pages@"),
);
const waitStep =
	uploadAt < 0 || deployAt < 0
		? undefined
		: pageSteps
				.slice(uploadAt + 1, deployAt)
				.find((s) => s.run?.includes("/artifacts"));
if (
	!waitStep ||
	waitStep.env?.ARTIFACT_NAME !== uploaded ||
	!waitStep.env?.GH_TOKEN ||
	!waitStep.run?.includes('"$ARTIFACT_NAME"') ||
	!waitStep.run?.includes("exit 1")
)
	fail(
		"ci.yml: pages must wait for its own artifact to be listed before deploy-pages",
	);
if (ci.jobs.pages?.permissions?.actions !== "read")
	fail("ci.yml: pages needs `actions: read` to list the run's artifacts");

// The aggregator (when there is one) waits on every merge-gating job and may
// only skip the filtered ones. `pages` is the deploy and `lighthouse` warns.
const allGreen = ci.jobs["all-green"];
if (allGreen) {
	const wants = allJobs.filter(
		(j) => !["pages", "lighthouse", "all-green"].includes(j),
	);
	if (!sameSet(asList(allGreen.needs), wants))
		fail(`ci.yml: all-green.needs should be: ${wants.join(", ")}`);
	const skips = (allGreen.steps?.[0]?.with?.["allowed-skips"] ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	const mayskip = wants.filter((j) => j !== "changes");
	if (!sameSet(skips, mayskip))
		fail(`ci.yml: all-green's allowed-skips should be every job but changes`);
}

// One Go toolchain image everywhere: the Dockerfile, the pin file the hooks
// and `gomod` run it from, and every workflow's job container. Dependabot
// watches the first two together; the workflows are bumped by hand.
const imageRef = /golang:[0-9][0-9.]*-bookworm@sha256:[0-9a-f]{64}/g;
const imageFiles = [
	"Dockerfile",
	"Dockerfile.release",
	"docker/golang/Dockerfile",
	"lefthook.yml",
	...readdirSync(".github/workflows")
		.filter((f) => f.endsWith(".yml"))
		.map((f) => `.github/workflows/${f}`),
];
const imageUses = new Map<string, string[]>();
for (const file of imageFiles) {
	for (const ref of new Set(
		(await read(file).catch(() => "")).match(imageRef) ?? [],
	)) {
		imageUses.set(ref, [...(imageUses.get(ref) ?? []), file]);
	}
}
if (imageUses.size > 1) {
	fail(
		"golang images disagree:\n" +
			[...imageUses]
				.map(
					([ref, files]) => `    ${ref.slice(0, 40)}...  ${files.join(", ")}`,
				)
				.join("\n"),
	);
}

// The dependency audit has to run the Go the image ships with. go.mod's `go`
// line can't say that (golangci-lint's image can't read a newer toolchain's
// export data, so it stays behind), and govulncheck audits whatever standard
// library it runs on.
const shippedGo = (await read("Dockerfile")).match(
	/^FROM golang:([0-9.]+)-/m,
)?.[1];
if (!shippedGo)
	fail(
		"Dockerfile: no `FROM golang:<version>-` line to compare the audit's Go with",
	);
for (const [file, from] of [
	[".github/workflows/ci.yml", "\n  advisories:"],
	[".github/workflows/advisory-scan.yml", ""],
]) {
	const text = await read(file);
	const used = text
		.slice(Math.max(0, text.indexOf(from)))
		.match(/go-version: "?([0-9.]+)"?/)?.[1];
	if (shippedGo && used !== shippedGo) {
		fail(
			`${file}: the audit sets up Go ${used ?? "(from go.mod)"} but the Dockerfile ships ${shippedGo}`,
		);
	}
}

// goreleaser compiles the published binaries (Dockerfile.release only copies
// them), so release.yml has to set up that same Go or the audit describes a
// standard library nobody receives.
const releaseGo = [
	...(await read(".github/workflows/release.yml")).matchAll(
		/go-version(?:-file)?: .+/g,
	),
].map((m) => m[0]);
if (
	shippedGo &&
	(releaseGo.length === 0 ||
		releaseGo.some((line) => line !== `go-version: "${shippedGo}"`))
) {
	fail(
		`.github/workflows/release.yml: the release builds with ${releaseGo.join(", ") || "no pinned Go"} but the Dockerfile ships ${shippedGo}`,
	);
}

// The web app has its own lockfile, and it is the one that ships. Both halves of
// the dependency audit (the pull request gate and the daily scan) have to read it,
// or a front-end advisory is found by neither.
for (const [file, from] of [
	[".github/workflows/ci.yml", "\n  advisories:"],
	[".github/workflows/advisory-scan.yml", ""],
]) {
	const text = await read(file);
	const audit = text.slice(Math.max(0, text.indexOf(from)));
	if (!/cd cmd\/hush-hush\/web && bun audit/.test(audit)) {
		fail(
			`${file}: the audit doesn't run \`bun audit\` in cmd/hush-hush/web, so its lockfile is unchecked`,
		);
	}
}

// pact-go's native library has to match the Go module.
const goMod = await read("go.mod");
const moduleVersion = goMod.match(
	/pact-foundation\/pact-go\/v2 (v[0-9.]+)/,
)?.[1];
const installed = (await read(".github/workflows/ci.yml")).match(
	/pact-go\/v2@(v[0-9.]+)/,
)?.[1];
if (moduleVersion && installed && moduleVersion !== installed) {
	fail(`ci.yml installs pact-go ${installed} but go.mod has ${moduleVersion}`);
}
const documented = (await read("CONTRIBUTING.md")).match(
	/pact-go\/v2@(v[0-9.]+)/,
)?.[1];
if (documented !== moduleVersion) {
	fail(
		`CONTRIBUTING.md installs pact-go ${documented} but go.mod has ${moduleVersion}`,
	);
}

// ---- 5. Tool images are pinned once -----------------------------------------

// Each hook tool's image is one `FROM <image>:<tag>@sha256:<digest>` line in
// docker/<tool>/Dockerfile, which a dependency bot reads. The hooks and CI run
// it through scripts/hook-tool.sh (or the Vale and ltex scripts), so no other
// file may spell the image out: a second copy is how the hook and CI end up
// running different versions.
const toolImages: Record<string, string> = {
	vale: "ghcr.io/alrayyes/vale",
	ltex: "ghcr.io/alrayyes/ltex-cli-plus",
	gitleaks: "ghcr.io/gitleaks/gitleaks",
	"golangci-lint": "golangci/golangci-lint",
	golang: "golang",
	hadolint: "hadolint/hadolint",
	goreleaser: "goreleaser/goreleaser",
};
const pinned = /^FROM ([^\s:@]+):\S+@sha256:[0-9a-f]{64}$/;
for (const [tool, image] of Object.entries(toolImages)) {
	const file = `docker/${tool}/Dockerfile`;
	const from = (await read(file).catch(() => ""))
		.split("\n")
		.filter((line) => line.startsWith("FROM "));
	if (from.length !== 1) {
		fail(`${file}: needs exactly one FROM line, found ${from.length}`);
		continue;
	}
	const match = from[0].match(pinned);
	if (!match) fail(`${file}: ${from[0]} is not pinned by tag and digest`);
	else if (match[1] !== image)
		fail(`${file}: pins ${match[1]}, expected ${image}`);
}

// The Go image is exempt in the workflows: `test` and `pact` use it as their
// job container, and section 4 holds every copy to the one the Dockerfile ships.
const specialised = Object.entries(toolImages).filter(([t]) => t !== "golang");
const spelled = [
	"lefthook.yml",
	...readdirSync(".github/workflows")
		.filter((f) => f.endsWith(".yml"))
		.map((f) => `.github/workflows/${f}`),
	...readdirSync("scripts")
		.filter((f) => f.endsWith(".sh") && !f.startsWith("test-"))
		.map((f) => `scripts/${f}`),
];
for (const file of spelled) {
	const text = await read(file);
	for (const [, image] of specialised) {
		if (
			new RegExp(`${image.replace(/[./]/g, "\\$&")}:[^\\s]*@sha256:`).test(text)
		)
			fail(`${file}: names the ${image} image, which belongs in its pin file`);
	}
}

// The styles ship in the Vale image, so there is nothing to fetch and pin. A
// `Packages` line would make the check depend on a download again.
if (/^[ \t]*Packages[ \t]*=/m.test(await read(".vale.ini")))
	fail(".vale.ini: has a Packages line, but the Vale image carries the styles");

// ---- 6. Dependabot groups multi-directory Docker entries --------------------

// A digest-only bump of an unchanged tag has no semver level, so a group that
// sets `update-types` never matches it and Dependabot raises one pull request
// per directory (#1121: each one red alone, because the guards in section 4
// and 5 want every copy of an image to agree). A dependency joins the first
// group it matches, so the last group of a multi-directory `docker` entry has
// to be a catch-all: `patterns: ["*"]` with no `update-types`, and `group-by:
// dependency-name` so one image's directories share a pull request.
// https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference
type DependabotEntry = {
	"package-ecosystem": string;
	directory?: string;
	directories?: string[];
	groups?: Record<
		string,
		{
			patterns?: string[];
			"update-types"?: string[];
			"group-by"?: string;
			"applies-to"?: string;
		}
	>;
};
const dependabot = Bun.YAML.parse(await read(".github/dependabot.yml")) as {
	updates: DependabotEntry[];
};
for (const entry of dependabot.updates) {
	if (entry["package-ecosystem"] !== "docker") continue;
	const dirs = entry.directories ?? [];
	if (dirs.length < 2) continue;
	const groups = Object.entries(entry.groups ?? {});
	const last = groups[groups.length - 1]?.[1];
	if (
		!last ||
		!last.patterns?.includes("*") ||
		last["update-types"] !== undefined ||
		last["group-by"] !== "dependency-name"
	)
		fail(
			`dependabot.yml: docker entry for ${dirs.join(", ")} needs a last group with patterns ["*"], no update-types and group-by: dependency-name, or a digest-only bump lands as one red pull request per directory`,
		);
}

// A failed browser test has to leave its trace and page snapshot behind, or a
// failure on main can only be rerun and guessed at.
const playwright = "cmd/hush-hush/web/playwright.config.ts";
const config = await read(playwright);
if (
	!/^\t\ttrace: \{ mode: ["']retain-on-failure["'], snapshots: false \},$/m.test(
		config,
	)
)
	fail(
		`${playwright}: use.trace should keep failures, without snapshots, which hang the specs that wait for animations`,
	);
if (
	!/name: ["']journey["'],[^}]*\buse: \{[^}]*\btrace: ["']retain-on-failure["']/.test(
		config,
	)
)
	fail(`${playwright}: the journey project should keep a full trace`);
if (!/^\t\tstdout: ["']pipe["'],$/m.test(config))
	fail(
		`${playwright}: webServer.stdout should be "pipe", or its errors are lost`,
	);
const kept = ci.jobs.e2e?.steps?.find((s) =>
	s.with?.name?.startsWith("e2e-failure-"),
);
if (
	kept?.if !== "failure()" ||
	!kept.uses?.startsWith("actions/upload-artifact@") ||
	kept.with?.name !== "e2e-failure-${{ github.run_attempt }}" ||
	kept.with?.path !== "cmd/hush-hush/web/test-results"
)
	fail(
		"ci.yml: the e2e job should upload cmd/hush-hush/web/test-results as e2e-failure-${{ github.run_attempt }} if: failure()",
	);
if (!filterMatches("ci-config", playwright))
	fail(`ci.yml: the ci-config filter should list ${playwright}`);

// ---- 7. The secret scan sees a pull request's commits -----------------------

// On pull_request the checkout is a detached merge commit: no local branch or
// tag reaches it or the commits under it, so --log-opts has to name HEAD or the
// job passes without reading them (#1182). Applied to a throwaway repository,
// with only PATH in the environment, since a hook exports GIT_DIR.
const scanOptions = (await read(".github/workflows/gitleaks.yml")).match(
	/--log-opts="([^"]+)"/,
)?.[1];
const scanRepo = mkdtempSync(join(tmpdir(), "scan-"));
const scanEnv = {
	PATH: process.env.PATH,
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_AUTHOR_NAME: "test",
	GIT_AUTHOR_EMAIL: "test@example.invalid",
	GIT_COMMITTER_NAME: "test",
	GIT_COMMITTER_EMAIL: "test@example.invalid",
};
const git = (...args: string[]) => {
	const ran = Bun.spawnSync(["git", "-C", scanRepo, ...args], { env: scanEnv });
	if (ran.exitCode !== 0)
		throw new Error(`git ${args.join(" ")}: ${ran.stderr.toString()}`);
	return ran.stdout.toString();
};
git("init", "-q", "-b", "main");
git("commit", "-q", "--allow-empty", "-m", "base");
git("checkout", "-q", "--detach");
git("commit", "-q", "--allow-empty", "-m", "from the pull request");
git("branch", "-q", "-D", "main");
if (
	!scanOptions ||
	!git("log", "--format=%s", ...scanOptions.split(" ")).includes(
		"from the pull request",
	)
)
	fail(
		`gitleaks.yml: --log-opts="${scanOptions ?? ""}" skips a commit only HEAD reaches, so a pull request's own commits go unscanned`,
	);

// ---- 8. The secret scan sees what a merge resolution adds -------------------

// git shows no patch for a merge unless it's asked to, so a line typed while
// resolving one would go unread (#1185).
const commitLine = (line: string) => {
	writeFileSync(join(scanRepo, "f"), `${line}\n`);
	git("add", "f");
	git("commit", "-q", "-m", line);
};
commitLine("base file");
git("branch", "-q", "other");
commitLine("ours");
const ours = git("rev-parse", "HEAD").trim();
git("checkout", "-q", "other");
commitLine("theirs");
git("checkout", "-q", "--detach", ours);
// The merge is meant to conflict, so its exit status isn't an error.
Bun.spawnSync(["git", "-C", scanRepo, "merge", "-q", "other"], {
	env: scanEnv,
});
commitLine("typed while resolving");
// Without a second parent there was no conflict and nothing is proved.
git("rev-parse", "-q", "--verify", "HEAD^2");
if (
	!scanOptions ||
	!git("log", "-p", "-U0", "--format=", ...scanOptions.split(" ")).includes(
		"\n+typed while resolving\n",
	)
)
	fail(
		`gitleaks.yml: --log-opts="${scanOptions ?? ""}" skips what a merge resolution adds`,
	);
rmSync(scanRepo, { recursive: true, force: true });

// ---- 9. A Dependabot merge starts the pipeline on main ----------------------

// GitHub starts no workflow for a push made with GITHUB_TOKEN, so arming with it
// merges bumps that are never tested on main or released (#1211).
const autoMergePath = ".github/workflows/dependabot-auto-merge.yml";
const autoMerge = (await read(autoMergePath)).replace(/^\s*#.*$/gm, "");
if (!/^on: pull_request_target$/m.test(autoMerge))
	fail(
		`${autoMergePath}: should run on pull_request_target, so it reads the Actions secret`,
	);
if (!/GH_TOKEN: \$\{\{ secrets\.RELEASE_TOKEN \}\}/.test(autoMerge))
	fail(
		`${autoMergePath}: should merge with RELEASE_TOKEN, or no workflow runs on main`,
	);
if (
	!autoMerge.includes(
		"\n    if: github.event.pull_request.user.login == 'dependabot[bot]' && github.event.pull_request.head.repo.full_name == github.repository\n",
	) ||
	autoMerge.includes("github.actor")
)
	fail(
		`${autoMergePath}: should gate on the pull request's author and head repository, never github.actor`,
	);
if (
	/actions\/checkout|gh pr checkout|git (fetch|clone|checkout)/.test(autoMerge)
)
	fail(`${autoMergePath}: must not check out code under pull_request_target`);

// ---- 10. Secrets are scanned before they leave the machine -----------------

const commitJobs = (
	Bun.YAML.parse(await read("lefthook.yml")) as {
		"pre-commit": { jobs: { name: string; run: string; glob?: unknown }[] };
	}
)["pre-commit"].jobs;
const staged = commitJobs.find((j) => j.name === "gitleaks");
if (!staged?.run.includes("hook-tool.sh gitleaks git --staged") || staged.glob)
	fail(
		"lefthook.yml: pre-commit should scan every staged change with gitleaks",
	);
if (!hookJobs.includes("gitleaks"))
	fail("lefthook.yml: pre-push should scan the outgoing commits with gitleaks");

// ---- 11. A stale event can't cancel the title check -------------------------

// A late `edited` event carries the old head. Unless the group names the head,
// it cancels the new head's run and the required check never reports.
const titleGroup = (
	Bun.YAML.parse(await read(".github/workflows/pr-title.yml")) as {
		concurrency: { group: string };
	}
).concurrency.group;
if (!titleGroup.includes("${{ github.event.pull_request.head.sha }}"))
	fail("pr-title.yml: concurrency.group should name the pull request's head");

// ---- result -----------------------------------------------------------------

if (failures.length > 0) {
	console.error(
		`${failures.length} problem${failures.length === 1 ? "" : "s"} in the pipeline wiring:\n`,
	);
	for (const message of failures) console.error(`- ${message}`);
	process.exit(1);
}
console.log(
	`ok: ${cases.length} paths, ${hookJobs.length} hook jobs, structure checks`,
);
