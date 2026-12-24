import type { SessionMeta, SlackPlace } from "@/shared/api";
import { routeHash } from "@/shared/config";
import { slackPlaceRoute } from "./slackInbox";

export function slackSource(state: { slackInbox: Parameters<typeof slackPlaceRoute>[1] }, session: SessionMeta, place?: SlackPlace): string | undefined {
  if (place) {
    const route = slackPlaceRoute(place, state.slackInbox);
    if (route) return routeHash(route);
  }
  const [team = "", channel = "", thread = ""] = (place?.key ?? session.slackPlace ?? "").split("/");
  if (!/^[A-Z0-9]+$/.test(team) || !/^[A-Z0-9]+$/.test(channel)) return;
  if (/^\d+\.\d{6}$/.test(thread)) {
    return `https://app.slack.com/archives/${channel}/p${thread.replace(".", "")}`;
  }
  return `https://app.slack.com/client/${team}/${channel}`;
}
