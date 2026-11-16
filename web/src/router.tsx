// The site's routes:
//   /                                  the workshop list
//   /workshops/<workshop>              a workshop, on its first page
//   /workshops/<workshop>/<page>       a workshop, on one of its lab pages
//   /playground                        the service playground
//   /how-it-works                      how the site is built and runs
//
// A static host serves a folder's index.html for /folder but usually has no SPA
// rewrite, so
// scripts/route-pages.mjs writes a copy of index.html at each of these paths
// after the build. Moving between lab pages stays inside one workshop route, so
// the emulator and the terminal keep their state; opening another workshop
// mounts a fresh WorkshopApp, which starts a fresh emulator.
import { createRootRoute, createRoute, createRouter, notFound, Outlet, redirect } from "@tanstack/react-router";
import { HowItWorksPage, NotFound, PlaygroundPage, WorkshopList, WorkshopPage } from "./pages.tsx";
import { WORKSHOP_BY_ID } from "./workshop/workshops/index.ts";

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFound });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  // Links from before the router opened a workshop with /?w=<id>.
  beforeLoad: ({ location }) => {
    const id = new URLSearchParams(location.searchStr).get("w");
    if (id !== null && WORKSHOP_BY_ID.has(id)) {
      throw redirect({ to: "/workshops/$workshopId/{-$pageId}", params: { workshopId: id }, replace: true });
    }
  },
  component: WorkshopList,
});

const workshopRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workshops/$workshopId/{-$pageId}",
  beforeLoad: ({ params }) => {
    const workshop = WORKSHOP_BY_ID.get(params.workshopId);
    if (!workshop) throw notFound();
    // An unknown page opens the workshop at its start rather than failing.
    if (params.pageId !== undefined && !workshop.pages.some((p) => p.id === params.pageId)) {
      throw redirect({ to: "/workshops/$workshopId/{-$pageId}", params: { workshopId: workshop.id }, replace: true });
    }
  },
  component: WorkshopPage,
});

const playgroundRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/playground",
  component: PlaygroundPage,
});

const howItWorksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/how-it-works",
  component: HowItWorksPage,
});

const routeTree = rootRoute.addChildren([indexRoute, workshopRoute, playgroundRoute, howItWorksRoute]);

export const router = createRouter({
  routeTree,
  basepath: import.meta.env.BASE_URL,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
