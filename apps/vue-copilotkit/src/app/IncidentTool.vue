<script setup lang="ts">
import { useFrontendTool } from '@copilotkit/vue/v2';
import { DemoTools } from '@soverius-ai/example-shared';
import type { Component } from 'vue';
import IncidentCard from './IncidentCard.vue';

// `show_incident`, the generative UI example of the CopilotKit Angular docs, so that every
// example offers the same tools.
useFrontendTool({
  ...DemoTools.incident,
  handler: async ({ id, severity }) => `Showing ${id} (${severity})`,
  // The card takes partial `args` in every state; CopilotKit's typings want them complete once
  // the call is executing, so the type is widened.
  render: IncidentCard as Component,
});
</script>

<template>
  <span hidden></span>
</template>
