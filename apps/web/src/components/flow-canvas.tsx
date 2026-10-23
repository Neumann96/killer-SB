"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  useUpdateNodeInternals,
  getBezierPath,
  type ConnectionLineComponentProps,
  type Node,
  type NodeProps,
  type NodeChange,
  type EdgeChange,
} from "@xyflow/react";
import {
  Copy,
  Link,
  Clock3,
  Flag,
  GitBranch,
  Maximize,
  MessageSquare,
  Paperclip,
  Minus,
  Plus,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  formatDelay,
  kindLabels,
  transitionButtons,
  type Block,
  type BlockKind,
  type FlowButton,
} from "@killer-sb/domain";
import { canChange, useEditor } from "@/lib/editor-store";
import { defaultAccents, IconButton } from "./ui";
import { TelegramText } from "./telegram-text";
import { BlockActions } from "./block-actions";

export const kindIcons = {
  start: Flag,
  message: MessageSquare,
  condition: GitBranch,
  delay: Clock3,
  action: Tag,
};
type CanvasNode = Node<{ block: Block }, "block">;

const FlowCard = memo(function FlowCard({
  data,
  selected,
  deletable,
}: NodeProps<CanvasNode>) {
  const { block } = data;
  const updateInternals = useUpdateNodeInternals();
  const handles = transitionButtons(block)
    .map((button) => button.id)
    .join(":");
  useEffect(() => {
    updateInternals(block.id);
  }, [block.id, handles, updateInternals]);
  const busyName = useEditor(
    (state) =>
      state.remote?.leases.find(
        (lease) =>
          lease.blockId === block.id &&
          !(
            lease.userId === state.remote?.user.id &&
            lease.editorId === state.remote?.editorId
          ),
      )?.name ?? null,
  );
  const canEdit = useEditor(
    (state) => state.remote?.project.permissions.edit ?? true,
  );
  const Icon = kindIcons[block.kind];
  const title = block.title.trim() || kindLabels[block.kind];
  const addBlock = useEditor((state) => state.addBlock);
  const duplicate = useEditor((state) => state.duplicate);
  const remove = useEditor((state) => state.remove);
  return (
    <article
      className={`flow-card accent-${defaultAccents[block.kind]} ${selected ? "is-selected" : ""} ${busyName ? "is-locked" : ""} kind-${block.kind}`}
    >
      {canEdit && (
        <>
          <div className="block-hover-actions nodrag nopan">
            <button
              type="button"
              aria-label={`Копировать блок «${block.title}»`}
              title="Копировать блок"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                duplicate(block.id, { select: false });
              }}
            >
              <Copy size={16} />
            </button>
          </div>
          <div className="block-hover-actions block-hover-actions-end nodrag nopan">
            <button
              type="button"
              aria-label={`Удалить блок «${block.title}»`}
              title={deletable ? "Удалить блок" : "Удаление недоступно"}
              disabled={!deletable}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                remove(block.id);
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
        </>
      )}
      {busyName && (
        <span className="block-lock-badge">Редактирует {busyName}</span>
      )}
      {block.kind !== "start" && (
        <Handle type="target" position={Position.Left} id="in" />
      )}
      <header className="flow-card-heading">
        <span className="block-icon" title={kindLabels[block.kind]}>
          <Icon size={15} strokeWidth={1.8} />
        </span>
        <h3 className="flow-card-title" title={title}>
          {title}
        </h3>
        {block.kind === "message" ? (
          <BlockActions blockId={block.id} title={title} />
        ) : (
          <span className="node-dot" />
        )}
      </header>
      <div className="flow-card-body">
        {block.attachment && (
          <span className="node-attachment">
            <Paperclip size={13} />
            {
              { image: "Фото", video: "Видео", audio: "Аудио", file: "Файл" }[
                block.attachment.kind
              ]
            }
          </span>
        )}
        {(block.kind === "message" || block.kind === "start") && (
          <p className={block.kind === "start" ? "command" : ""}>
            <TelegramText
              text={block.text || "Добавьте текст сообщения"}
              format={block.kind === "message" ? block.textFormat : "plain"}
            />
          </p>
        )}
        {block.kind === "delay" && (
          <div className="node-value">
            <Clock3 size={15} />
            <strong>{formatDelay(block)}</strong>
          </div>
        )}
        {block.kind === "action" && (
          <>
            <p className="node-caption">Добавить метку</p>
            <span className="tag-value">
              <Tag size={12} />
              {block.tag || "Без метки"}
            </span>
          </>
        )}
        {block.kind === "condition" && (
          <>
            <p className="node-caption">У подписчика есть метка</p>
            <span className="tag-value">{block.tag || "Выберите метку"}</span>
          </>
        )}
      </div>
      {block.kind === "message" && block.buttons.length > 0 ? (
        <div className="node-buttons">
          {block.buttons.map((button) => (
            <div
              className={`node-button${button.action !== "url" ? " has-button-port" : ""}`}
              data-button-style={button.style}
              key={button.id}
            >
              <span>{button.label || "Без названия"}</span>
              {button.action === "url" ? (
                <Link size={13} />
              ) : (
                <Handle
                  className="button-source-handle"
                  type="source"
                  position={Position.Right}
                  id={button.id}
                  title={`Соединить кнопку «${button.label || "Без названия"}» с блоком`}
                />
              )}
            </div>
          ))}
        </div>
      ) : block.kind === "condition" ? (
        <div className="node-buttons">
          {[
            ["yes", "Да, есть"],
            ["no", "Нет метки"],
          ].map(([id, label]) => (
            <div className="node-button has-button-port" key={id}>
              <span>{label}</span>
              <Handle
                className="button-source-handle"
                type="source"
                position={Position.Right}
                id={id}
                title={`Соединить ветку «${label}» с блоком`}
              />
            </div>
          ))}
        </div>
      ) : (
        <Handle type="source" position={Position.Right} id="next" />
      )}
      {block.kind === "message" &&
        block.buttons.length > 0 &&
        !transitionButtons(block).length && (
          <Handle type="source" position={Position.Right} id="next" />
        )}
      {!(block.kind === "message" && transitionButtons(block).length) &&
        block.kind !== "condition" && (
          <button
            type="button"
            disabled={!canEdit || Boolean(busyName)}
            className="node-add nodrag nopan"
            aria-label={`Добавить сообщение после «${block.title}»`}
            title="Добавить следующее сообщение"
            onClick={(event) => {
              event.stopPropagation();
              addBlock("message", undefined, block.id);
            }}
          >
            <Plus size={12} />
          </button>
        )}
    </article>
  );
});

const nodeTypes = { block: FlowCard };
const nodeDataCache = new WeakMap<Block, CanvasNode["data"]>();

function getNodeData(block: Block): CanvasNode["data"] {
  // Keep unchanged data stable so memoized cards survive edits to another block.
  let data = nodeDataCache.get(block);
  if (!data) {
    data = { block };
    nodeDataCache.set(block, data);
  }
  return data;
}
function connectionAppearance(color: string) {
  const style: CSSProperties & { "--connection-color": string } = {
    stroke: color,
    strokeWidth: 1.75,
    "--connection-color": color,
  };
  return {
    style,
    markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
  };
}
const neutralConnection = connectionAppearance("#858995");
// Match button fills in telegram-buttons.css; reuse four marker/style variants.
const buttonConnections = {
  success: connectionAppearance("#27864c"),
  danger: connectionAppearance("#d83d50"),
  primary: connectionAppearance("#2876d0"),
};
function buttonConnection(
  buttons: readonly FlowButton[] | undefined,
  handleId: string | null | undefined,
) {
  const style = buttons?.find(
    (button) => button.id === handleId && button.action !== "url",
  )?.style;
  return style ? buttonConnections[style] : neutralConnection;
}
const edgeDefaults = {
  type: ConnectionLineType.Bezier,
  // Inset button handles need connections above nodes, including selected ones.
  zIndex: 1001,
  ...neutralConnection,
};

function ButtonConnectionLine({
  fromNode,
  fromHandle,
  toNode,
  toHandle,
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
}: ConnectionLineComponentProps<CanvasNode>) {
  const sourceNode = fromHandle.type === "source" ? fromNode : toNode;
  const sourceHandle = fromHandle.type === "source" ? fromHandle : toHandle;
  const block = sourceNode?.data.block;
  const { style } = buttonConnection(
    block?.kind === "message" ? block.buttons : undefined,
    sourceHandle?.id,
  );
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    targetX: toX,
    targetY: toY,
    sourcePosition: fromPosition,
    targetPosition: toPosition,
  });
  return (
    <path
      className="react-flow__connection-path"
      d={path}
      fill="none"
      style={style}
    />
  );
}
const fitOptions = { padding: 0.12, duration: 250 };
const proOptions = { hideAttribution: true };

function CanvasControls() {
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="canvas-controls">
      <div className="control-group">
        <IconButton
          label="Уменьшить"
          onClick={() => zoomOut({ duration: 180 })}
        >
          <Minus size={16} />
        </IconButton>
        <span className="zoom-label">{Math.round(zoom * 100)}%</span>
        <IconButton label="Увеличить" onClick={() => zoomIn({ duration: 180 })}>
          <Plus size={16} />
        </IconButton>
        <span className="control-divider" />
        <IconButton
          label="Показать всю схему"
          onClick={() => fitView(fitOptions)}
        >
          <Maximize size={16} />
        </IconButton>
      </div>
    </div>
  );
}

function CanvasInner() {
  const remote = useEditor((s) => s.remote);
  const editable = remote?.project.permissions.edit ?? true;
  const flow = useEditor((state) => state.flow);
  const buttonSources = useEditor(
    useShallow(
      (state) =>
        new Map(
          state.flow.nodes
            .filter((block) => block.kind === "message")
            .map((block) => [block.id, block.buttons] as const),
        ),
    ),
  );
  const selectedId = useEditor((state) => state.selectedId);
  const select = useEditor((state) => state.select);
  const [palette, setPalette] = useState(false);
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const { screenToFlowPosition, setCenter } = useReactFlow();
  const incomingSources = useMemo(() => {
    const incoming = new Map<string, string[]>();
    for (const edge of flow.edges) {
      const sources = incoming.get(edge.target);
      if (sources) sources.push(edge.source);
      else incoming.set(edge.target, [edge.source]);
    }
    return incoming;
  }, [flow.edges]);
  const nodes = useMemo(() => {
    const multipleStarts =
      flow.nodes.filter((node) => node.kind === "start").length > 1;
    return flow.nodes.map((block): CanvasNode => ({
      id: block.id,
      type: "block",
      position: block.position,
      data: getNodeData(block),
      selected: block.id === selectedId,
      deletable:
        canChange([block.id, ...(incomingSources.get(block.id) ?? [])]) &&
        (block.kind !== "start" || multipleStarts),
      draggable: canChange([block.id]),
      connectable: editable && canChange([block.id]),
    }));
  }, [flow.nodes, incomingSources, selectedId, remote, editable]);
  const edges = useMemo(
    () =>
      flow.edges.map((edge) => ({
        ...edge,
        ...buttonConnection(buttonSources.get(edge.source), edge.sourceHandle),
        selected: selectedEdges.includes(edge.id),
      })),
    [flow.edges, buttonSources, selectedEdges],
  );
  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    const positions = changes.flatMap((change) =>
      change.type === "position" && change.position
        ? [{ id: change.id, ...change.position }]
        : [],
    );
    if (positions.length) useEditor.getState().move(positions);
    for (const change of changes)
      if (change.type === "remove") useEditor.getState().remove(change.id);
  }, []);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    const removed = changes
      .filter((change) => change.type === "remove")
      .map((change) => change.id);
    if (removed.length) useEditor.getState().disconnect(removed);
    setSelectedEdges((current) => {
      let next = current;
      for (const change of changes)
        if (change.type === "select")
          next = change.selected
            ? [...next.filter((id) => id !== change.id), change.id]
            : next.filter((id) => id !== change.id);
      return next;
    });
  }, []);
  function add(kind: BlockKind) {
    const bounds = ref.current?.getBoundingClientRect();
    const position = screenToFlowPosition({
      x: (bounds?.left ?? 0) + (bounds?.width ?? 800) / 2 - 110,
      y: (bounds?.top ?? 0) + 180,
    });
    useEditor.getState().addBlock(kind, position);
    setPalette(false);
    setCenter(position.x + 132, position.y + 110, {
      zoom: 0.85,
      duration: 220,
    });
  }
  return (
    <div className="canvas" ref={ref}>
      <ReactFlow<CanvasNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        defaultEdgeOptions={edgeDefaults}
        connectionLineType={ConnectionLineType.Bezier}
        connectionLineStyle={edgeDefaults.style}
        connectionLineComponent={ButtonConnectionLine}
        proOptions={proOptions}
        onInit={(instance) => {
          if ((ref.current?.clientWidth ?? 900) < 650)
            instance.setCenter(407, 300, { zoom: 0.85 });
        }}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_, node) => select(node.id)}
        onPaneClick={() => {
          select(null);
          setPalette(false);
        }}
        onConnect={(connection) => {
          if (connection.source && connection.target)
            useEditor
              .getState()
              .connect(
                connection.source,
                connection.target,
                connection.sourceHandle ?? "next",
              );
        }}
        defaultViewport={{ x: 36, y: 75, zoom: 0.8 }}
        minZoom={0.25}
        maxZoom={1.5}
        panOnDrag
        selectionOnDrag={false}
        nodesDraggable={editable}
        nodesConnectable={editable}
        deleteKeyCode={["Backspace", "Delete"]}
        snapToGrid
        snapGrid={[10, 10]}
        onlyRenderVisibleElements
        ariaLabelConfig={{
          "node.a11yDescription.default":
            "Нажмите Enter, чтобы выбрать блок. Стрелки перемещают выбранный блок.",
          "controls.zoomIn.ariaLabel": "Увеличить",
          "controls.zoomOut.ariaLabel": "Уменьшить",
        }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          color="#d6d7dc"
          gap={22}
          size={1}
        />
      </ReactFlow>
      <div className="add-block-wrap">
        <button
          className="button add-block-button"
          disabled={!editable}
          onClick={() => setPalette(!palette)}
          aria-expanded={palette}
        >
          <Plus size={16} />
          Добавить блок
        </button>
        {palette && (
          <div className="block-palette">
            <div className="palette-heading">
              Новый блок
              <IconButton
                label="Закрыть список блоков"
                onClick={() => setPalette(false)}
              >
                <X size={15} />
              </IconButton>
            </div>
            {(
              [
                "start",
                "message",
                "condition",
                "delay",
                "action",
              ] as BlockKind[]
            ).map((kind) => {
              const Icon = kindIcons[kind];
              return (
                <button key={kind} onClick={() => add(kind)}>
                  <span className={`block-icon accent-${defaultAccents[kind]}`}>
                    <Icon size={17} />
                  </span>
                  <span>
                    <strong>{kindLabels[kind]}</strong>
                    <small>
                      {
                        {
                          message: "Текст и кнопки",
                          condition: "Разделить на две ветки",
                          delay: "Подождать перед следующим шагом",
                          action: "Добавить метку подписчику",
                          start: "Вход в сценарий",
                        }[kind]
                      }
                    </small>
                  </span>
                  <Plus size={15} />
                </button>
              );
            })}
          </div>
        )}
      </div>
      <CanvasControls />
    </div>
  );
}

export function FlowCanvas() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
