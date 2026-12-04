"use client";
import { ExplorationWorkspace } from "@/components/explorer/ExplorationWorkspace";
import type { SidebarMode } from "@/components/explorer/PlacesSidebar";
import HousingMap from "./HousingMap";
export function HousingExplorer({ initialSidebar = "collapsed", initialAcrossTime = false }: {
  initialSidebar?: SidebarMode; initialAcrossTime?: boolean;
}) {
  return <ExplorationWorkspace initialSidebar={initialSidebar} initialAcrossTime={initialAcrossTime}
    renderMap={(selection, onSelectionChange, history) => <HousingMap selection={selection} onSelectionChange={onSelectionChange} timelineYear={history.year} hasCensus={history.hasCensus} placesOverlay={history.placesOverlay} placesExpanded={history.placesExpanded} onCollapsePlaces={history.collapsePlaces} historicalPhotoGroups={history.photoGroups} onPhotoViewport={history.onPhotoViewport} />} />;
}
