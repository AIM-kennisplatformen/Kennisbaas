import { Handle, Position } from '@xyflow/react';

export function CustomNode({ data, isConnectable, selected }) {
  const nodeBackground = data.background || '#fff';

  return (
    <div
      className="custom-node relative transition-all duration-200 p-0"
      style={{
        color: data.color || '#000',
        border: selected
          ? '3px solid #1a73e8'
          : data.border || '1px solid #000',
        borderRadius: data.borderRadius || '3px',
        fontSize: data.fontSize || '12px',
        fontWeight: data.fontWeight || 'normal',
        width: data.width || 'auto',
        whiteSpace: data.whiteSpace || 'normal',
        boxShadow: selected
          ? '0 0 0 2px rgba(26, 115, 232, 0.2), 0 4px 12px rgba(0, 0, 0, 0.15)'
          : data.boxShadow || 'none',
      }}
    >
      {/* Handles on all four sides - hidden but functional - direct children of top-level div */}
      <Handle
        type="source"
        position={Position.Top}
        id="top"
        isConnectable={isConnectable}
        className="opacity-0 pointer-events-none"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="right"
        isConnectable={isConnectable}
        className="opacity-0 pointer-events-none"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        isConnectable={isConnectable}
        className="opacity-0 pointer-events-none"
      />
      <Handle
        type="source"
        position={Position.Left}
        id="left"
        isConnectable={isConnectable}
        className="opacity-0 pointer-events-none"
      />
      
      {/* Also add target handles on all sides - hidden but functional */}
      <Handle
        type="target"
        position={Position.Top}
        id="target-top"
        isConnectable={isConnectable}
        className="opacity-0 pointer-events-none"
      />
      <Handle
        type="target"
        position={Position.Right}
        id="target-right"
        isConnectable={isConnectable}
        className="opacity-0 pointer-events-none"
      />
      <Handle
        type="target"
        position={Position.Bottom}
        id="target-bottom"
        isConnectable={isConnectable}
        className="opacity-0 pointer-events-none"
      />
      <Handle
        type="target"
        position={Position.Left}
        id="target-left"
        isConnectable={isConnectable}
        className="opacity-0 pointer-events-none"
      />

      {/* Flexbox container with drag handle and content */}
      <div className="flex h-full">
        {/* First child: Drag Handle - fixed width */}
        <div
          className="group/handle flex items-center justify-center  cursor-movew hover:brightness-[0.85] transition-[filter] duration-200 w-6 shrink-0"
          style={{
            background: nodeBackground,
            borderTopLeftRadius: data.borderRadius || '3px',
            borderBottomLeftRadius: data.borderRadius || '3px',
          }}
        >
          <div className="flex flex-col gap-0.5">
            <div className="w-[3px] h-[3px] bg-black/30 rounded-full transition-[width] duration-500 ease-in-out group-hover/handle:w-[15px]" />
            <div className="w-[3px] h-[3px] bg-black/30 rounded-full transition-[width] duration-500 ease-in-out group-hover/handle:w-[15px]" />
            <div className="w-[3px] h-[3px] bg-black/30 rounded-full transition-[width] duration-500 ease-in-out group-hover/handle:w-[15px]" />
          </div>
        </div>

        {/* Second child: Content - takes remaining space */}
        <div
          className="nodrag text-left flex-1 cursor-default"
          style={{
            padding: data.padding || '10px',
            background: nodeBackground,
            borderTopRightRadius: data.borderRadius || '3px',
            borderBottomRightRadius: data.borderRadius || '3px',
          }}
        >
          {data.label}
        </div>
      </div>
    </div>
  );
}