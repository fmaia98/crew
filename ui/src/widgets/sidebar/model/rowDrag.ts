export interface RowDrag {
  dragging: boolean;
  start(id: string): void;
  end(): void;
}
