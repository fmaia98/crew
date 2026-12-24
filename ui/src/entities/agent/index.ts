export {
  AGENT_COLORS,
  AGENT_NAME_MAX,
  type AgentTone,
  agentChoice,
  agentHost,
  agentOf,
  agentStatus,
  agentWhere,
  cleanName,
  conversationOf,
  handleFor,
  handleOf,
  hostChange,
  insertMention,
  isAgentConversation,
  isEarlierConversation,
  keptNote,
  leadingMention,
  matchAgents,
  mentionAt,
  moveNote,
  nameProblem,
  onHost,
  originLabel,
  relocated,
  runsOn,
} from "./lib/agents";
export { AGENT_FACES, avatarSvg, faceOf, isCustomColor, matePaint } from "./lib/faces";
export { mateThreads, placeKind, placeLabel, placeRoute, threadPreview, threadTitle } from "./lib/mateThreads";
export { activePlaces, hasSlackSessions } from "./lib/places";
export { AgentAvatar } from "./ui/AgentAvatar";
