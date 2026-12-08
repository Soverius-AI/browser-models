<script setup lang="ts">
import { ToolCallStatus } from '@copilotkit/core';
import type { DemoToolArgs } from '@soverius-ai/example-shared';

// `args` holds the arguments so far while `status` is "inProgress".
defineProps<{
  args: DemoToolArgs<'incident'>;
  status: ToolCallStatus;
}>();
</script>

<template>
  <p v-if="status === ToolCallStatus.InProgress" data-testid="incident">
    Loading incident {{ args.id }}…
  </p>
  <article v-else data-testid="incident">
    <strong>{{ args.id }}</strong> <span>{{ args.severity }}</span>
  </article>
</template>
