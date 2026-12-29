// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// Better Sidebar: spaces, agents, or both in one block (lists). A layout puts one copy per block, and `view` in its props picks which part; the project menu and its cards
// are the same mod opened as overlays.
import { View } from "gpui-kit";
import { props } from "herdr";
import { Spaces } from "./views/spaces.js";
import { Agents } from "./views/agents.js";
import { Lists } from "./views/lists.js";
import { LeadOffer, NewMenu, PlanCard, ProjectMenu, StatusCard } from "./views/project-menu.js";
import { AddDialog, LeadDialog, NewProjectDialog, RenameDialog } from "./views/project-dialogs.js";
import { ProjectSettings } from "./views/project-settings.js";
import { guardStart } from "./host-full-view.js";

const PARTS = { lists: Lists, agents: Agents, "project-menu": ProjectMenu, "project-new-menu": NewMenu, "project-lead-offer": LeadOffer, "project-settings": ProjectSettings, "project-status": StatusCard, "project-plan": PlanCard, "project-rename": RenameDialog, "project-add": AddDialog, "project-lead": LeadDialog, "project-new": NewProjectDialog };

export default class BetterSidebar extends View {
  init(given, cx) {
    const Part = PARTS[props()?.view] ?? Spaces;
    this.part = new Part();
    this.part.init(given, cx);
  }

  render(cx) {
    return this.part.render(cx);
  }
}

guardStart(BetterSidebar);
