import { Handle, Position } from '@xyflow/react';

export function CustomNode({ data, isConnectable }) {
  return (
    <div
      style={{
        background: data.background || '#fff',
        color: data.color || '#000',
        border: data.border || '1px solid #000',
        borderRadius: data.borderRadius || '3px',
        padding: data.padding || '10px',
        fontSize: data.fontSize || '12px',
        fontWeight: data.fontWeight || 'normal',
        width: data.width || 'auto',
        whiteSpace: data.whiteSpace || 'normal',
        boxShadow: data.boxShadow || 'none',
      }}
    >
      {/* Handles on all four sides - hidden but functional */}
      <Handle
        type="source"
        position={Position.Top}
        id="top"
        isConnectable={isConnectable}
        style={{ opacity: 0 }}
      />
      <Handle
        type="source"
        position={Position.Right}
        id="right"
        isConnectable={isConnectable}
        style={{ opacity: 0 }}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        isConnectable={isConnectable}
        style={{ opacity: 0 }}
      />
      <Handle
        type="source"
        position={Position.Left}
        id="left"
        isConnectable={isConnectable}
        style={{ opacity: 0 }}
      />
      
      {/* Also add target handles on all sides - hidden but functional */}
      <Handle
        type="target"
        position={Position.Top}
        id="target-top"
        isConnectable={isConnectable}
        style={{ opacity: 0 }}
      />
      <Handle
        type="target"
        position={Position.Right}
        id="target-right"
        isConnectable={isConnectable}
        style={{ opacity: 0 }}
      />
      <Handle
        type="target"
        position={Position.Bottom}
        id="target-bottom"
        isConnectable={isConnectable}
        style={{ opacity: 0 }}
      />
      <Handle
        type="target"
        position={Position.Left}
        id="target-left"
        isConnectable={isConnectable}
        style={{ opacity: 0 }}
      />
      
      <div>{data.label}</div>
    </div>
  );
}