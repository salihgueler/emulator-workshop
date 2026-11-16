// The components the routes in router.tsx render.
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { HowItWorksArticle } from "./workshop/HowItWorks.tsx";
import { Picker } from "./workshop/Picker.tsx";
import { WORKSHOP_BY_ID, WORKSHOPS } from "./workshop/workshops/index.ts";

// Both pages pull in large code (just-bash and the CLI glue, or every AWS SDK
// client), so the workshop list loads neither until it is needed.
const WorkshopApp = lazy(() => import("./workshop/WorkshopApp.tsx"));
const Playground = lazy(() => import("./App.tsx"));

const SITE = "AWS Emulator workshops";
const workshopRoute = getRouteApi("/workshops/$workshopId/{-$pageId}");

function useTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

function Loading({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p className="route-loading">Loading…</p>}>{children}</Suspense>;
}

export function NotFound() {
  useTitle(`Page not found · ${SITE}`);
  return (
    <div className="nb-desk">
      <main className="nb-sheet contents">
        <h1>Page not found</h1>
        <p className="contents-intro">
          There is no workshop at this address. <Link to="/">See all workshops</Link>.
        </p>
      </main>
    </div>
  );
}

export function WorkshopList() {
  useTitle(SITE);
  return <Picker workshops={WORKSHOPS} />;
}

export function WorkshopPage() {
  const { workshopId, pageId } = workshopRoute.useParams();
  const navigate = useNavigate();
  const workshop = WORKSHOP_BY_ID.get(workshopId);
  useTitle(workshop ? `${workshop.title} · ${SITE}` : SITE);
  if (!workshop) return <NotFound />;
  const current = Math.max(
    0,
    workshop.pages.findIndex((p) => p.id === pageId),
  );
  return (
    <Loading>
      <WorkshopApp
        // Another workshop gets a fresh WorkshopApp, and with it a fresh emulator.
        key={workshop.id}
        workshop={workshop}
        current={current}
        onOpen={(index, replace) =>
          void navigate({
            to: "/workshops/$workshopId/{-$pageId}",
            // The first page is the workshop's own address.
            params: { workshopId: workshop.id, pageId: index === 0 ? undefined : workshop.pages[index].id },
            replace,
          })
        }
      />
    </Loading>
  );
}

export function PlaygroundPage() {
  useTitle("AWS Emulator in your browser");
  return (
    <Loading>
      <Playground />
    </Loading>
  );
}

export function HowItWorksPage() {
  useTitle(`How it works · ${SITE}`);
  return <HowItWorksArticle />;
}
