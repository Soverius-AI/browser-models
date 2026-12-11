<script setup lang="ts">
import { CopilotKitProvider } from '@copilotkit/vue';
import { standardUI } from '@copilotkit/vue/generative-ui';
import { agent } from './agent';
import ChatPage from './ChatPage.vue';
import ModelActivity from './ModelActivity.vue';
import { MODEL_ACTIVITY } from '@soverius-ai/browser-models-agui';
import {
  modelActivitySchema,
  sandboxDesignSkill,
} from '@soverius-ai/example-shared';
import type { Component } from 'vue';

// `agents__unsafe_dev_only` is CopilotKit Vue's prop for agents that run in the page.
// (`selfManagedAgents` does the same but logs a license warning.)
const agents = { default: agent };
// Passed with v-bind, because Vue reads `open-generative-ui` as `openGenerativeUi` and
// `generative-ui` as `generativeUi`: CopilotKit needs the camelCase names.
const generativeUi = {
  // `openGenerativeUI` registers the `generateSandboxedUi` tool and the sandbox renderer
  // (JetBrains websandbox).
  openGenerativeUI: { designSkill: sandboxDesignSkill },
  // The model draws all of CopilotKit's standard components.
  generativeUI: { ui: standardUI },
};
const activityRenderers = [
  {
    activityType: MODEL_ACTIVITY,
    content: modelActivitySchema,
    render: ModelActivity as Component,
  },
];
</script>

<template>
  <CopilotKitProvider
    :agents__unsafe_dev_only="agents"
    v-bind="generativeUi"
    :render-activity-messages="activityRenderers"
  >
    <ChatPage />
  </CopilotKitProvider>
</template>
