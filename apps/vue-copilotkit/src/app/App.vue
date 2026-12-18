<script setup lang="ts">
import { CopilotKitProvider } from '@copilotkit/vue';
import { standardUI } from '@copilotkit/vue/generative-ui';
import { agent, express } from './agent';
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
// A2UI Express writes CopilotKit's standard components: it reads their catalog from the run and
// CopilotKit draws the views. Without Express the page has the `generateSandboxedUi` tool and its
// sandbox renderer (JetBrains websandbox). Each side leaves the other out: its guide would go
// into every run. Passed with v-bind, because Vue reads `generative-ui` as `generativeUi` and
// `open-generative-ui` as `openGenerativeUi`: CopilotKit needs the camelCase names.
const ui = express
  ? { generativeUI: { ui: standardUI } }
  : { openGenerativeUI: { designSkill: sandboxDesignSkill } };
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
    v-bind="ui"
    :render-activity-messages="activityRenderers"
  >
    <ChatPage />
  </CopilotKitProvider>
</template>
