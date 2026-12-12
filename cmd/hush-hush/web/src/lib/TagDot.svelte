<script lang="ts">
import { tagDot } from '#lib/tagColour.js';

let { tag }: { tag: string } = $props();
</script>

<span aria-hidden="true" data-testid="tag-dot" class="size-2 shrink-0 rounded-full {tagDot(tag)}"></span>
