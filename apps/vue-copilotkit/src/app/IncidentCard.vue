<script setup lang="ts">
import { ToolCallStatus } from '@copilotkit/core';
import {
  incidentBars,
  incidentLook,
  type DemoToolArgs,
} from '@soverius-ai/example-shared';
import { computed } from 'vue';

// `args` holds the arguments so far while `status` is "inProgress".
const props = defineProps<{
  args: DemoToolArgs<'incident'>;
  status: ToolCallStatus;
}>();

const look = computed(() => incidentLook(props.args.severity));
const bars = computed(() => incidentBars(look.value));
</script>

<template>
  <p
    v-if="status === ToolCallStatus.InProgress"
    data-testid="incident"
    class="my-2 animate-pulse text-sm opacity-70"
  >
    Loading incident {{ args.id }}…
  </p>
  <article
    v-else
    data-testid="incident"
    class="card card-border my-2 w-full max-w-sm bg-base-100 shadow-sm"
  >
    <div class="card-body gap-3 p-4">
      <div class="flex items-center gap-3">
        <span
          :class="[
            'grid size-11 shrink-0 place-items-center rounded-full text-xl',
            look.accent,
          ]"
          aria-hidden="true"
          >{{ look.icon }}</span
        >
        <div class="min-w-0 flex-1">
          <div class="text-xs font-medium uppercase tracking-wide opacity-60">
            Incident
          </div>
          <strong class="block truncate font-mono text-base">{{
            args.id
          }}</strong>
        </div>
        <span
          :class="[look.badge, 'shrink-0 px-2.5 font-semibold uppercase']"
          >{{ args.severity }}</span
        >
      </div>
      <div
        :class="['flex gap-1 bg-transparent', look.accent]"
        aria-hidden="true"
      >
        <span v-for="(bar, index) in bars" :key="index" :class="bar" />
      </div>
      <div class="text-sm">
        <strong>{{ look.label }}.</strong>
        {{ ' ' }}<span class="opacity-75">{{ look.note }}</span>
      </div>
    </div>
  </article>
</template>
