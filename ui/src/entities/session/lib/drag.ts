export const SESSION_DRAG_TYPE = "application/x-yard-session";

export const dragHasSession = (dt: DataTransfer | null) => !!dt && Array.from(dt.types).includes(SESSION_DRAG_TYPE);
