"use client";

import { Icon } from "@/components/ui/Icon";
import { openSampleReport } from "./actions";
import { useReport } from "./ReportContext";
import {
  CATEGORIES,
  CATEGORY_LIST,
  OBJECTIVES,
  OBJECTIVE_LIST,
  type CategoryId,
  type ObjectiveId,
} from "./sample-data";

export function ExamplePicker() {
  const { cat, obj, announced, setCat, setObj } = useReport();

  return (
    <section className="lp-section lp-bg-white" id="examples" aria-labelledby="examples-title">
      <div className="container">
        <div className="lp-sec-head">
          <p className="lp-eyebrow">Try an example</p>
          <h2 id="examples-title">Pick a category and an objective. The sample report changes with you.</h2>
          <p>
            Choices update the sample report above straight away. No loading, because it is all sample
            content.
          </p>
        </div>
        <div className="lp-pick">
          <fieldset>
            <legend>Example category</legend>
            <div className="lp-opts">
              {CATEGORY_LIST.map((c) => (
                <span key={c.id} className="lp-opt-wrap">
                  <input
                    className="lp-vh"
                    type="radio"
                    name="cat"
                    id={`cat-${c.id}`}
                    value={c.id}
                    checked={cat === c.id}
                    onChange={() => setCat(c.id as CategoryId)}
                  />
                  <label htmlFor={`cat-${c.id}`}>{c.name}</label>
                </span>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Objective</legend>
            <div className="lp-opts">
              {OBJECTIVE_LIST.map((o) => (
                <span key={o.id} className="lp-opt-wrap">
                  <input
                    className="lp-vh"
                    type="radio"
                    name="obj"
                    id={`obj-${o.id}`}
                    value={o.id}
                    checked={obj === o.id}
                    onChange={() => setObj(o.id as ObjectiveId)}
                  />
                  <label htmlFor={`obj-${o.id}`}>{o.name}</label>
                </span>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="lp-pick-foot">
          <p role="status" aria-live="polite">
            {announced
              ? `Sample report updated: ${CATEGORIES[cat].name}, ${OBJECTIVES[obj].name.toLowerCase()}.`
              : ""}
          </p>
          <button className="lp-btn lp-btn-primary" type="button" onClick={openSampleReport}>
            Explore an example report
            <Icon name="arrow" className="lp-up" />
          </button>
        </div>
      </div>
    </section>
  );
}
