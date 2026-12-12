<script lang="ts">
import { Button } from '#lib/components/ui/button/index.js';
import { page } from '$app/state';
import { pageArticle } from './articles.js';
import { openHelp } from './help.svelte.js';
</script>

<Button
	type="button"
	variant="outline"
	class="min-h-11 min-w-11 rounded-full font-bold compact:min-h-9 compact:min-w-9"
	aria-label="Help for this page"
	aria-haspopup="dialog"
	onclick={() => openHelp(pageArticle(page.url.pathname))}
>
	?
</Button>
