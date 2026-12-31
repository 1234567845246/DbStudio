<script setup lang="ts">
import { computed } from 'vue';
import type { TableRef, TableSchemaDetail } from '../../../shared/database';
import { useLocale } from '../composables/useLocale';

type RelationDirection = 'outgoing' | 'incoming';

interface GraphRelation {
  key: string;
  direction: RelationDirection;
  table: string;
  fromColumn: string;
  toColumn: string;
  id: number;
  seq: number;
}

const props = defineProps<{ detail: TableSchemaDetail }>();
const emit = defineEmits<{
  selectTable: [table: TableRef];
  insertJoin: [sql: string];
}>();
const { t } = useLocale();

function relationKey(
  direction: RelationDirection,
  table: string,
  fromColumn: string,
  toColumn: string,
): string {
  return [direction, table.toLowerCase(), fromColumn.toLowerCase(), toColumn.toLowerCase()].join('\0');
}

const relations = computed<GraphRelation[]>(() => {
  const unique = new Map<string, GraphRelation>();
  const add = (
    direction: RelationDirection,
    table: string,
    fromColumn: string,
    toColumn: string,
    id: number,
    seq: number,
  ) => {
    const key = relationKey(direction, table, fromColumn, toColumn);
    if (!unique.has(key)) unique.set(key, { key, direction, table, fromColumn, toColumn, id, seq });
  };

  for (const fk of props.detail.foreignKeys) {
    add('outgoing', fk.toTable, fk.fromColumn, fk.toColumn, fk.id, fk.seq);
  }
  for (const fk of props.detail.incomingForeignKeys) {
    add('incoming', fk.fromTable, fk.fromColumn, fk.toColumn, fk.id, fk.seq);
  }

  return [...unique.values()].sort((a, b) =>
    a.direction.localeCompare(b.direction) ||
    a.table.localeCompare(b.table) ||
    a.fromColumn.localeCompare(b.fromColumn) ||
    a.toColumn.localeCompare(b.toColumn),
  );
});
const outgoing = computed(() => relations.value.filter((relation) => relation.direction === 'outgoing'));
const incoming = computed(() => relations.value.filter((relation) => relation.direction === 'incoming'));
const graphHeight = computed(() =>
  Math.max(140, Math.max(outgoing.value.length, incoming.value.length) * 64 + 48),
);
const centerY = computed(() => graphHeight.value / 2);

function rowY(index: number): number {
  return 54 + index * 64;
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function qualifiedTable(tableName: string): string {
  return `${quoteIdent(props.detail.schema)}.${quoteIdent(tableName)}`;
}

function relatedConstraint(relation: GraphRelation): GraphRelation[] {
  return relations.value
    .filter((item) =>
      item.direction === relation.direction &&
      item.table === relation.table &&
      item.id === relation.id,
    )
    .sort((a, b) => a.seq - b.seq);
}

function buildJoinSql(relation: GraphRelation): string | null {
  const constraint = relatedConstraint(relation);
  if (!constraint.length || constraint.some((item) => !item.fromColumn || !item.toColumn)) {
    return null;
  }

  const conditions = constraint.map((item) => relation.direction === 'outgoing'
    ? `t0.${quoteIdent(item.fromColumn)} = t1.${quoteIdent(item.toColumn)}`
    : `t1.${quoteIdent(item.fromColumn)} = t0.${quoteIdent(item.toColumn)}`);
  return `SELECT *\nFROM ${qualifiedTable(props.detail.name)} AS t0\nJOIN ${qualifiedTable(relation.table)} AS t1\n  ON ${conditions.join('\n AND ')};`;
}

function selectRelatedTable(relation: GraphRelation) {
  emit('selectTable', {
    schema: props.detail.schema,
    name: relation.table,
    type: 'table',
  });
}

function insertJoin(relation: GraphRelation) {
  const sql = buildJoinSql(relation);
  if (sql) emit('insertJoin', sql);
}

function handleNodeKeydown(event: KeyboardEvent, relation: GraphRelation) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  selectRelatedTable(relation);
}

function handleJoinKeydown(event: KeyboardEvent, relation: GraphRelation) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  insertJoin(relation);
}
</script>

<template>
  <section class="foreign-key-graph" :aria-label="t('外键关系图')">
    <p v-if="relations.length === 0" class="foreign-key-empty">{{ t('未发现外键关系') }}</p>
    <svg
      v-else
      class="foreign-key-svg"
      :viewBox="`0 0 680 ${graphHeight}`"
      :style="{ height: `${graphHeight}px` }"
      role="group"
      :aria-label="t('外键关系图')"
    >
      <defs>
        <marker id="fk-arrow-out" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" />
        </marker>
        <marker id="fk-arrow-in" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" />
        </marker>
      </defs>

      <text class="graph-heading" x="12" y="20">{{ t('引用的表') }}</text>
      <text class="graph-heading" x="478" y="20">{{ t('引用当前表的表') }}</text>

      <g v-for="(relation, index) in outgoing" :key="relation.key">
        <path
          class="graph-edge outgoing-edge"
          :d="`M 270 ${centerY} C 238 ${centerY}, 232 ${rowY(index)}, 202 ${rowY(index)}`"
          marker-end="url(#fk-arrow-out)"
        />
        <g
          v-if="buildJoinSql(relation)"
          class="join-chip"
          :transform="`translate(230 ${Math.round((centerY + rowY(index)) / 2)})`"
          role="button"
          tabindex="0"
          :aria-label="t('带入 JOIN 模板')"
          @click.stop="insertJoin(relation)"
          @keydown.stop="handleJoinKeydown($event, relation)"
        >
          <rect x="-25" y="-12" width="50" height="24" rx="8" />
          <text text-anchor="middle" dominant-baseline="central">JOIN</text>
        </g>
        <g
          class="graph-node outgoing-node"
          :transform="`translate(12 ${rowY(index) - 22})`"
          role="button"
          tabindex="0"
          :aria-label="t('查看表结构：{name}', { name: relation.table })"
          @click="selectRelatedTable(relation)"
          @keydown="handleNodeKeydown($event, relation)"
        >
          <title>{{ relation.table }}: {{ relation.fromColumn }} → {{ relation.toColumn }}</title>
          <rect width="190" height="44" rx="10" />
          <text class="node-table" x="12" y="18">{{ relation.table }}</text>
          <text class="node-columns" x="12" y="34">{{ relation.fromColumn }} → {{ relation.toColumn }}</text>
        </g>
      </g>

      <g v-for="(relation, index) in incoming" :key="relation.key">
        <path
          class="graph-edge incoming-edge"
          :d="`M 410 ${centerY} C 442 ${centerY}, 448 ${rowY(index)}, 478 ${rowY(index)}`"
          marker-end="url(#fk-arrow-in)"
        />
        <g
          v-if="buildJoinSql(relation)"
          class="join-chip"
          :transform="`translate(450 ${Math.round((centerY + rowY(index)) / 2)})`"
          role="button"
          tabindex="0"
          :aria-label="t('带入 JOIN 模板')"
          @click.stop="insertJoin(relation)"
          @keydown.stop="handleJoinKeydown($event, relation)"
        >
          <rect x="-25" y="-12" width="50" height="24" rx="8" />
          <text text-anchor="middle" dominant-baseline="central">JOIN</text>
        </g>
        <g
          class="graph-node incoming-node"
          :transform="`translate(478 ${rowY(index) - 22})`"
          role="button"
          tabindex="0"
          :aria-label="t('查看表结构：{name}', { name: relation.table })"
          @click="selectRelatedTable(relation)"
          @keydown="handleNodeKeydown($event, relation)"
        >
          <title>{{ relation.table }}: {{ relation.fromColumn }} → {{ relation.toColumn }}</title>
          <rect width="190" height="44" rx="10" />
          <text class="node-table" x="12" y="18">{{ relation.table }}</text>
          <text class="node-columns" x="12" y="34">{{ relation.fromColumn }} → {{ relation.toColumn }}</text>
        </g>
      </g>

      <g class="current-node" :transform="`translate(270 ${centerY - 26})`">
        <rect width="140" height="52" rx="12" />
        <text text-anchor="middle" dominant-baseline="central" x="70" y="26">{{ detail.name }}</text>
      </g>
    </svg>
  </section>
</template>

<style scoped src="../styles/foreign-key-mini-graph.css"></style>