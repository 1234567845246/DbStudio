<script setup lang="ts">
import type { DatabaseEngine } from '../../../shared/driver';

withDefaults(defineProps<{
  engine: DatabaseEngine;
  size?: number;
}>(), {
  size: 20,
});
</script>

<template>
  <span class="database-engine-icon" :class="`database-engine-icon--${engine}`" aria-hidden="true">
    <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none">
      <template v-if="engine === 'sqlite'">
        <ellipse cx="12" cy="5.25" rx="7.5" ry="3" />
        <path d="M4.5 5.25v13.2c0 1.65 3.36 3 7.5 3s7.5-1.35 7.5-3V5.25" />
        <path d="M4.5 11.7c0 1.65 3.36 3 7.5 3s7.5-1.35 7.5-3" />
      </template>
      <template v-else-if="engine === 'mongodb'">
        <path d="M12.15 2.3c-3.85 4.1-5.3 7.55-4.3 11.2.6 2.2 2.05 3.6 3.55 4.25V22h1.35v-4.25c2.35-1.1 3.8-3.2 3.8-6.1 0-3.35-1.5-6.35-4.4-9.35Z" />
        <path d="M12.05 7.1c.25 3.1.15 6.05-.15 9.05" />
      </template>
      <template v-else-if="engine === 'mysql'">
        <ellipse cx="12" cy="5" rx="7.5" ry="3" />
        <path d="M4.5 5v13c0 1.65 3.36 3 7.5 3 2.25 0 4.28-.4 5.65-1.05" />
        <path d="M19.5 5v7.1M4.5 11.3c0 1.65 3.36 3 7.5 3 1.6 0 3.1-.2 4.35-.6" />
        <path d="M14.4 17.1c1.25-.3 2.55-.25 3.3.2.75.45.65 1.2-.35 1.55-1.05.35-2.65.2-3.35-.35-.5-.4-.25-1 .4-1.4Z" />
      </template>
      <template v-else-if="engine === 'sqlserver'">
        <rect x="4" y="3" width="16" height="5" rx="1.5" />
        <rect x="4" y="9.5" width="16" height="5" rx="1.5" />
        <rect x="4" y="16" width="16" height="5" rx="1.5" />
        <path d="M7.25 5.5h.01M7.25 12h.01M7.25 18.5h.01M10 5.5h7M10 12h7M10 18.5h7" />
      </template>
      <template v-else-if="engine === 'redis'">
        <path d="m12 3 8 4-8 4-8-4 8-4Z" />
        <path d="m4 7 8 4v9l-8-4V7ZM20 7l-8 4v9l8-4V7Z" />
        <path d="m8 5 8 4M8 16l2 1M14 14l2-1" />
      </template>
      <template v-else>
        <ellipse cx="12" cy="5.25" rx="7.5" ry="3" />
        <path d="M4.5 5.25v13.2c0 1.65 3.36 3 7.5 3s7.5-1.35 7.5-3V5.25M4.5 11.7c0 1.65 3.36 3 7.5 3s7.5-1.35 7.5-3" />
      </template>
    </svg>
  </span>
</template>

<style scoped src="../styles/database-engine-icon.css"></style>
