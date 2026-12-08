<script setup lang="ts">
import { useFrontendTool } from '@copilotkit/vue/v2';
import { DemoTools } from '@soverius-ai/example-shared';

// `change_background`, the frontend tool example of the CopilotKit Angular docs, so that every
// example offers the same tools.
const emit = defineEmits<{ change: [background: string] }>();

useFrontendTool({
  ...DemoTools.background,
  handler: async (args) => {
    const background = DemoTools.gradient(args);
    emit('change', background);
    return { background };
  },
});
</script>

<template>
  <span hidden></span>
</template>
