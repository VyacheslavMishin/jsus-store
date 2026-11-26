import { UndoRedoHistory } from '../../../src';

export interface CounterState {
  value: number;
  label: string;
}

export type CounterDelta =
  | { readonly type: 'add'; readonly delta: number }
  | { readonly type: 'label'; readonly value: string };

export interface CounterHelperOptions {
  readonly initialValue?: number;
  readonly initialLabel?: string;
  readonly maxCapacity?: number;
  readonly initialCapacity?: number;
  readonly useIsEmptyGroup?: boolean;
  readonly onApply?: (state: CounterState, group: CounterDelta[], callIndex: number) => void;
  readonly onAdd?: (state: CounterState, amount: number) => void;
}

export function createCounterHistory(options: CounterHelperOptions = {}) {
  const target: CounterState = {
    value: options.initialValue ?? 0,
    label: options.initialLabel ?? 'init'
  };

  let applyCalls = 0;

  const history = new UndoRedoHistory({
    target,
    maxCapacity: options.maxCapacity,
    initialCapacity: options.initialCapacity,
    isEmptyGroup: options.useIsEmptyGroup ? (group: CounterDelta[]) => group.length === 0 : undefined,
    strategies: {
      add: (state, amount: number): CounterDelta[] => {
        options.onAdd?.(state, amount);
        if (amount === 0) {
          return [];
        }
        state.value += amount;
        return [{ type: 'add', delta: -amount }];
      },
      reset: (state): CounterDelta[] => {
        if (state.value === 0) {
          return [];
        }
        const prev = state.value;
        state.value = 0;
        return [{ type: 'add', delta: prev }];
      },
      setLabel: (state, label?: string): CounterDelta[] => {
        const nextLabel = label ?? 'default';
        if (state.label === nextLabel) {
          return [];
        }
        const prev = state.label;
        state.label = nextLabel;
        return [{ type: 'label', value: prev }];
      }
    },
    applyDeltas: (state, group: CounterDelta[]): CounterDelta[] => {
      applyCalls++;
      options.onApply?.(state, group, applyCalls);

      const inverse: CounterDelta[] = [];
      for (let i = 0; i < group.length; i++) {
        const d = group[i];
        if (d.type === 'add') {
          state.value += d.delta;
          inverse.push({ type: 'add', delta: -d.delta });
        } else {
          const prev = state.label;
          state.label = d.value;
          inverse.push({ type: 'label', value: prev });
        }
      }

      inverse.reverse();
      return inverse;
    }
  });

  return { target, history };
}

export interface MiniGraphEdge {
  readonly from: string;
  readonly to: string;
}

export interface MiniGraphState {
  readonly nodes: Set<string>;
  readonly edges: MiniGraphEdge[];
}

export type GraphDelta =
  | { readonly type: 'addNode'; readonly id: string }
  | { readonly type: 'removeNode'; readonly id: string }
  | { readonly type: 'addEdge'; readonly from: string; readonly to: string; readonly index: number }
  | { readonly type: 'removeEdge'; readonly index: number };

export function createMiniGraphHistory(maxCapacity?: number) {
  const target: MiniGraphState = {
    nodes: new Set<string>(),
    edges: []
  };

  const history = new UndoRedoHistory({
    target,
    maxCapacity,
    isEmptyGroup: (group: GraphDelta[]) => group.length === 0,
    strategies: {
      addNode: (graph, id: string): GraphDelta[] => {
        if (graph.nodes.has(id)) {
          return [];
        }
        graph.nodes.add(id);
        return [{ type: 'removeNode', id }];
      },
      addEdge: (graph, edge: MiniGraphEdge): GraphDelta[] => {
        if (!graph.nodes.has(edge.from) || !graph.nodes.has(edge.to)) {
          throw new Error(`Cannot add edge ${edge.from}->${edge.to}: missing node`);
        }
        const index = graph.edges.length;
        graph.edges.push({ from: edge.from, to: edge.to });
        return [{ type: 'removeEdge', index }];
      },
      removeNode: (graph, id: string): GraphDelta[] => {
        if (!graph.nodes.has(id)) {
          return [];
        }

        const undoOps: GraphDelta[] = [];
        for (let i = graph.edges.length - 1; i >= 0; i--) {
          const edge = graph.edges[i];
          if (edge.from === id || edge.to === id) {
            graph.edges.splice(i, 1);
            undoOps.push({
              type: 'addEdge',
              from: edge.from,
              to: edge.to,
              index: i
            });
          }
        }

        graph.nodes.delete(id);
        undoOps.push({ type: 'addNode', id });
        undoOps.reverse();
        return undoOps;
      }
    },
    applyDeltas: (graph, group: GraphDelta[]): GraphDelta[] => {
      const inverse: GraphDelta[] = [];

      for (let i = 0; i < group.length; i++) {
        const d = group[i];
        if (d.type === 'addNode') {
          graph.nodes.add(d.id);
          inverse.push({ type: 'removeNode', id: d.id });
        } else if (d.type === 'removeNode') {
          for (let j = 0; j < graph.edges.length; j++) {
            const e = graph.edges[j];
            if (e.from === d.id || e.to === d.id) {
              throw new Error(`Invariant violation: node "${d.id}" still has incident edges`);
            }
          }
          graph.nodes.delete(d.id);
          inverse.push({ type: 'addNode', id: d.id });
        } else if (d.type === 'addEdge') {
          if (!graph.nodes.has(d.from) || !graph.nodes.has(d.to)) {
            throw new Error(`Invariant violation: missing node for edge ${d.from}->${d.to}`);
          }
          graph.edges.splice(d.index, 0, { from: d.from, to: d.to });
          inverse.push({ type: 'removeEdge', index: d.index });
        } else {
          const removed = graph.edges.splice(d.index, 1)[0];
          inverse.push({
            type: 'addEdge',
            from: removed.from,
            to: removed.to,
            index: d.index
          });
        }
      }

      inverse.reverse();
      return inverse;
    }
  });

  return { target, history };
}