<script setup lang="ts">
import { CopilotChat } from '@copilotkit/vue';
import { useDevtools, useModelStore } from '@soverius-ai/browser-models-vue';
import {
  ContextMeter,
  devtoolsFromUrl,
  ExpressExample,
  ExpressWorkbench,
  modelLabel,
  statusBadge,
} from '@soverius-ai/example-shared';
import { onUnmounted, ref, shallowRef } from 'vue';
import { agent, context7, contextMeter, express, models } from './agent';
import BackgroundTool from './BackgroundTool.vue';
import TodoManager from './copilotkit-docs/TodoManager.vue';
import WeatherTool from './copilotkit-docs/WeatherTool.vue';
import IncidentTool from './IncidentTool.vue';
import ModelsPanel from './ModelsPanel.vue';
import TripPlan from './TripPlan.vue';

const state = useModelStore(models);
const contextUse = shallowRef(contextMeter.getState());
onUnmounted(
  contextMeter.subscribe(() => (contextUse.value = contextMeter.getState())),
);
const background = ref('');
const baseUrl = import.meta.env.BASE_URL;
useDevtools(agent, import.meta.env.DEV || devtoolsFromUrl());

function onModelChange(event: Event): void {
  void models.selectModel((event.target as HTMLSelectElement).value);
}
</script>

<template>
  <main class="flex h-full flex-col sm:flex-row" :style="{ background }">
    <!-- Next to the Express workbench on a wide page. On a narrow one the workbench comes
         between the header and the chat. -->
    <div class="contents sm:flex sm:min-h-0 sm:min-w-0 sm:flex-1 sm:flex-col">
      <header class="border-b border-base-300 bg-base-100">
        <nav class="navbar min-h-14 flex-wrap gap-2 px-4">
          <a
            class="flex items-center gap-2 font-semibold"
            href="https://soverius.ai"
            target="_blank"
          >
            <img
              :src="`${baseUrl}favicon.svg`"
              alt="Soverius AI"
              class="size-7"
            />
            <h1 class="text-base font-semibold">browser-models</h1>
          </a>
          <span class="badge badge-soft badge-primary">Vue</span>
          <!-- The same example with its tools or with A2UI Express: each has its own
             agent (agent.ts), so the page loads again. -->
          <div class="join" role="group" aria-label="Generative UI">
            <a
              class="btn join-item btn-sm"
              :class="{ 'btn-active': !express }"
              :href="ExpressExample.url(false)"
              :aria-current="!express"
            >
              Tools
            </a>
            <a
              class="btn join-item btn-sm"
              :class="{ 'btn-active': express }"
              :href="ExpressExample.url(true)"
              :aria-current="express"
            >
              A2UI Express
            </a>
          </div>
          <span v-if="context7.enabled" class="badge badge-soft badge-accent">
            MCP · Context7
          </span>
          <span
            data-testid="context"
            class="badge badge-soft"
            :class="ContextMeter.badge(contextUse)"
          >
            {{ ContextMeter.text(contextUse) }}
          </span>

          <div class="ml-auto flex flex-wrap items-center gap-2">
            <select
              class="select select-sm w-72"
              aria-label="Model"
              :value="state.selectedModel"
              @change="onModelChange"
            >
              <option v-for="id in models.modelIds" :key="id" :value="id">
                {{ modelLabel(id) }}
              </option>
            </select>

            <span
              data-testid="model"
              class="badge badge-soft h-auto"
              :class="statusBadge(state.availability)"
            >
              {{ models.agent.engine(state.selectedModel).id }} ·
              {{ state.availability }}
            </span>

            <button
              v-if="state.availability === 'downloadable'"
              type="button"
              class="btn btn-primary btn-sm"
              @click="models.download()"
            >
              Download the model
            </button>
            <progress
              v-else-if="state.availability === 'downloading'"
              class="progress progress-primary w-28"
              :value="state.progress ?? 0"
            ></progress>
          </div>
        </nav>

        <div class="flex flex-col gap-2 px-4 pb-3">
          <p
            v-if="state.availability === 'unavailable'"
            role="alert"
            class="alert alert-warning alert-soft py-2 text-sm"
          >
            This model cannot run in this browser (no Prompt API or no WebGPU).
            Pick another one.
          </p>
          <p
            v-if="state.error"
            role="alert"
            class="alert alert-error alert-soft py-2 text-sm"
          >
            {{ state.error }}
          </p>
          <ModelsPanel />
          <!-- The same tools in every example, in this order: it is the order in the prompt.
             An Express run offers the model no tools. -->
          <template v-if="!express">
            <TodoManager />
            <WeatherTool />
            <IncidentTool />
            <BackgroundTool @change="background = $event" />
            <TripPlan />
          </template>
        </div>
      </header>

      <div class="order-last min-h-0 min-w-0 flex-1">
        <CopilotChat v-if="state.availability === 'available'" />
      </div>
    </div>
    <component
      :is="ExpressWorkbench.TAG"
      v-if="express"
      class="shrink-0 border-b border-base-300 bg-base-200/70 sm:w-1/2 sm:overflow-hidden sm:border-b-0 sm:border-l"
    />
  </main>
</template>
