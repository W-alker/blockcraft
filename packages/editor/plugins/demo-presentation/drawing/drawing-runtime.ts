import {DrawingCanvas} from './drawing-canvas';
import {DrawingToolbarComponent, type DrawingToolType} from './drawing-toolbar.component';
import {
  ArrowTool,
  CalloutTool,
  DiamondTool,
  type DrawingTool,
  EllipseTool,
  EraserTool,
  HighlighterTool,
  LaserTool,
  LineTool,
  PenTool,
  RectTool,
  TextTool,
  TriangleTool,
} from './drawing-tools';

export {DrawingCanvas, DrawingToolbarComponent};

export function createDrawingTools(): Map<DrawingToolType, DrawingTool> {
  return new Map<DrawingToolType, DrawingTool>([
    ['pen', new PenTool()],
    ['highlighter', new HighlighterTool()],
    ['eraser', new EraserTool()],
    ['line', new LineTool()],
    ['rect', new RectTool()],
    ['ellipse', new EllipseTool()],
    ['triangle', new TriangleTool()],
    ['diamond', new DiamondTool()],
    ['arrow', new ArrowTool()],
    ['text', new TextTool()],
    ['laser', new LaserTool()],
    ['callout', new CalloutTool()],
  ]);
}
