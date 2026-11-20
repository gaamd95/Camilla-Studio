# Entities, vertical pipeline list, Filters page

Design notes for the next big Pipeline change (issue #8), agreed on 2026-11-19. Supersedes the remaining parts of #3 (copy/paste filters between channels) and finishes #4 (grouped blocks).

## Why

- The Pipeline list view is a horizontal "snake" of blocks: it is hard to see which channels each block touches. CamillaGUI shows steps as vertical cards with a fixed row of channel chips (`all 0 1 2 3`), which reads better.
- The Filters panel can show, move and delete filters, but it cannot create them, has no multi-select and no batch actions (delete, assign to channels, copy to other channels).
- Automatic grouping (#4) helps with configs made of many single-filter steps, but users want to build blocks explicitly: name them, connect them once, put the filters inside.

## Decisions

### 1. An entity is a CamillaDSP Filter step

A Filter step already has everything an entity needs:

| Entity | Config |
| --- | --- |
| name | `description` of the step |
| connections (chips / graph ports) | `channels` |
| contents | `names` (filters, in order) |
| on/off | `bypassed` |

- Nothing is stored outside the config: CamillaDSP and CamillaGUI read the same file.
- The same filters apply to every channel of the entity, so inputs = outputs = its channels. Routing and summing stay in the mixer.
- Channels that need different filters are different entities ("Front L", "Front R").
- A "composite entity" (different filters per channel, a mixer inside, inputs != outputs) was considered and postponed: it would need data outside the config and a translation to several steps.

### 2. Typical use: one entity per channel

For example "Front L" holds everything for that output, in processing order: crossover, EQ, delay, gain.

### 3. Sub-groups inside an entity (computed, never stored)

The filters of an entity are shown in automatic sub-groups by kind, in chain order:

- consecutive filters of the same kind form one sub-group; crossover (HP/LP) and EQ count as one kind ("Crossover + EQ");
- if the kind alternates (EQ, delay, EQ) there are three sub-groups;
- this is the existing `groupMembers` / `groupKind` logic in `src/pipeline/groups.ts`, applied inside one step instead of across a run of steps.

### 4. List view: hybrid of CamillaGUI and the current list

- Vertical cards, one per step, in execution order. Mixer and Processor steps get their own cards.
- Card header: drag handle, step number, editable name, and the channel chips of **all** outputs in a fixed column (active ones filled with the channel colour; click to add/remove a channel), Bypass, `...`.
- Card body: the sub-groups as in today's list view:
  - "Crossover + EQ · 4 filters" with the mini curve (`MiniCurve`) and an EQ button (block EQ window, `GroupEqDialog`);
  - "Delay and gain · 2 filters" with a summary ("1.2 ms · −1.5 dB", `groupSummary`).
- Clicking a sub-group expands it into the single filters: drag handle to reorder, clickable main value, × to remove, "Open block EQ", "Ungroup".
- "+ filter" at the bottom of the card.
- The current horizontal list layout goes away.

### 5. Graph view

- An entity is a framed node with its name and one port per channel: it is connected once.
- Inside the frame, the same sub-groups as blocks in a row, e.g. [Crossover + EQ] → [Delay and gain].
- Click a sub-group: block EQ window (EQ kinds) or the exploded view (delay/gain, FIR), as today (`GroupEqDialog`, `GroupPeek`). Click the frame: name, channels, bypass, delete.
- A filter added from the palette creates an entity with that filter, or can be dropped into an existing frame.
- Today the graph has one node per filter (`graphFromConfig`): this becomes one node per Filter step.

### 6. Old projects

- Configs with many single-filter steps keep today's automatic grouping as a view.
- Where consecutive Filter steps have the same channels, an action "Merge into one entity" merges them into one step. Same processing (same channels, same order), one undo step.
- After merging, the entity is real and automatic grouping is no longer needed for it.

### 7. Filters page (new sidebar entry)

A "Filters" page next to EQ and Pipeline, replacing the modal `FiltersPanel` (which becomes a link to the page).

- Table: checkbox, name, type (colour by kind), main values, where it is used (entity and channel chips, or "unused").
- Search, filter by kind (EQ, Crossover, Delay and gain, Unused), "+ New filter" (type catalogue of the palette + `FilterForm`).
- Multi-select (checkboxes, Shift+click range, select all).
- Batch actions on the selection, each one undo step:
  - Create entity (name, channels, position in the pipeline);
  - Add to entity;
  - Copy to channels: independent copies with new names (`L_63` → `FR_63`) or linked (same filters), into a new entity or appended to an existing one; warn for Conv (FIR) filters that share a coefficient file;
  - Duplicate;
  - Delete (confirmation lists where they were used).
- Click a name: filter panel (type, parameters, rename, bypass).

## Implementation steps

Each step: `npx tsc -b`, `npx vitest run`, new tests, demo check on desktop and phone width.

1. **Model** (`src/pipeline/edit.ts`, `src/pipeline/groups.ts`): step name read/write, `mergeSteps` for "Merge into one entity", sub-groups of one step, entity colour/category. Tests: merging gives the same compiled processing per channel; sub-groups follow chain order.
2. **Vertical list view** (`src/views/PipelineView.tsx`, `src/views/pipeline.css`): rewrite as cards. Reuse `useChannelBadge`, `FilterItem`, `GroupItem` (as the sub-group row), `MiniCurve`, `GroupEqDialog`, `moveRange`/`deleteRange`, `setStepChannels`.
3. **Filters page** (new `src/views/FiltersView.tsx` + sidebar entry). Reuse `filterInventory`, `deleteUnusedFilters`, `moveFilterBetweenSteps` (`src/filters/usage.ts`), the palette catalogue (`src/filters/catalog.ts`, `BlockPalette`), `FilterForm`, `duplicateFilter`, `renameFilter`, `deleteFilterEverywhere`, `addFilterStep` (`src/pipeline/edit.ts`). New pure module for copy-to-channels with renaming (was planned as `src/filters/clipboard.ts` in #3).
4. **Graph entities** (`src/graph/model.ts`, `src/graph/compile.ts`, `src/views/PipelineGraphView.tsx`): node per Filter step with framed sub-groups; compile it back to one step whose channels come from the cables. Keep `collapseGraph` (`src/graph/groups.ts`) only for old configs, with "Merge into one entity".

## Notes for whoever picks this up

- Already on main (0.9.3 + unreleased work): Filters panel, editable EQ table with drag-to-reorder (`src/eq/reorder.ts`), grouped blocks in list and graph, exploded group view, mouse wheel only on a clicked value, "click block = select, click number = type".
- Demo testing uses a fake CamillaDSP. It must apply `SetConfigValue` (parameter updates), otherwise edits revert after Studio's verification. `test/system/dummyCamilla.mjs` does not handle it yet.
- Two Studio tabs on the same CamillaDSP overwrite each other's values: keep one tab per demo.
- Commit messages, CHANGELOG and release notes in English.

## Status (2026-11-20)

Done on `feature/entities`:

- Step 0: `scripts/demo-camilla.mjs` (fake CamillaDSP that applies `SetConfigValue`) and `scripts/demo/demo.yml`.
- Step 1: model in `src/pipeline/entities.ts` (name, sub-groups, merge, per-channel processing check).
- Step 2: vertical list of entity cards with channel chips and "Merge into one entity".
- Step 3: Filters page (`src/views/FiltersView.tsx`, logic in `src/filters/batch.ts`); the modal Filters panel is gone.
- Step 4: graph keeps entities when it compiles (`GraphNode.entity`) and draws a named frame per entity.

Follow-ups done (issue #10, 2026-11-20):

- Graph: a filter created from the palette inside a frame joins that entity at the clicked point of the chain.
- Graph: the frame name opens a window with name, channels, bypass and delete (`src/views/EntityDialog.tsx`).
- List: clickable main value in the filter rows (delay, gain, limiter, loudness).
- Graph: Bypass on a block of a multi-filter entity applies to the whole entity (`bypassTargets`), so the step is never split.
