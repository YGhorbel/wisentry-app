"use client";

import { CitationsView } from "./citations-view";
import { OpportunitiesView } from "./opportunities-view";
import { SectionFrame } from "./section-frame";

export function SourcesSection() {
  return (
    <SectionFrame section="sources">
      {({ tab, promptId }) =>
        tab === "opportunities" ? (
          <OpportunitiesView embedded={true} promptId={promptId} />
        ) : (
          <CitationsView embedded={true} promptId={promptId} />
        )
      }
    </SectionFrame>
  );
}
