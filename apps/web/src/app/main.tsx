import { createRoot } from "react-dom/client";
import { PhoneWelcome } from "@/pages/phone-welcome";
import { phonePage } from "@/shared/lib";
import { App } from "./ui/App";
import "./styles/styles.css";

if ((window as any).__CREW_GLASS__ === true) document.documentElement.classList.add("glass");
if ((window as any).__CREW_MAC_OVERLAY__ === true) document.documentElement.classList.add("mac-overlay");

const phone = phonePage(location.href);
createRoot(document.getElementById("root")!).render(phone ? <PhoneWelcome {...phone} /> : <App />);
