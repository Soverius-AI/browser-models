<!-- From the CopilotKit Vue docs, useFrontendTool, "Basic tool with a Zod schema and async handler":
     https://docs.copilotkit.ai/reference/vue/hooks/useFrontendTool
     Changed: the name, description and parameters are the shared ones of every example. -->
<script setup lang="ts">
import { ref } from "vue";
import { useFrontendTool } from "@copilotkit/vue/v2";
import { DemoTools } from "@soverius-ai/example-shared";

const todos = ref<string[]>([]);

useFrontendTool({
  ...DemoTools.todo,
  handler: async ({ text, priority }) => {
    todos.value.push(text);
    return `Added "${text}" with ${priority} priority`;
  },
});
</script>

<template>
  <ul>
    <li v-for="(todo, i) in todos" :key="i">{{ todo }}</li>
  </ul>
</template>
