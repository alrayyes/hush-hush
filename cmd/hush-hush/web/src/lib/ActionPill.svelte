<script lang="ts">
import { actionLabel, actionTone } from '#lib/audit-actions.js';

// One audit action as a pill: the word says what happened, the colour only
// helps the eye. The audit log and a secret's recent activity share it.
let { action }: { action: string } = $props();

const tones = {
	muted: 'border-border text-text-muted',
	info: 'border-accent text-accent',
	warning: 'border-warning text-warning',
	danger: 'border-error text-error',
};
</script>

<span
	data-testid="action-pill"
	class="inline-flex w-fit items-center rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap {tones[actionTone(action)]}"
>{actionLabel(action)}</span>
