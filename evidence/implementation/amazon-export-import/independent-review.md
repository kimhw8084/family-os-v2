# Independent rendered review — Amazon import

Reviewers: independent read-only design-review agent and primary implementer. Scope was the authenticated private-import page in Chromium and WebKit at desktop and phone viewports; test data was synthetic.

## Findings and corrections

1. **P2 — phone recovery target was 36px high.** The retry action was difficult to tap reliably. Mobile buttons and icon controls now have at least 44px by 44px hit areas, and the archive test measures the actual rendered retry size. The route contract measures visible controls on all application routes in Chromium and WebKit phone profiles.
2. **Lower-priority density — full SHA-256 wrapped across several phone lines.** The complete provenance value is now available on demand through a native 44px disclosure. The row shows an abbreviated prefix/suffix, a directional cue, and a changing “Show/Hide full hash” label; source coverage remains visible. The browser test expands it with pointer and keyboard input, verifies the exact digest, then closes it before capture.

## Re-review

The read-only reviewer inspected the final four captures after the corrections, including both phone engines and desktop. It confirmed the touch control, compact hash, legible coverage, and appropriate WebKit keyboard focus treatment. It reported no remaining actionable design defects in this narrow flow.

Screenshots: `evidence/screens/amazon-export-upload-chromium-desktop.png`, `amazon-export-upload-chromium-mobile.png`, `amazon-export-upload-webkit-desktop.png`, and `amazon-export-upload-webkit-mobile.png`.

## Scanner-backed screenshot review

An independent read-only review inspected the actual clean-preview and quarantined synthetic-import captures in Chromium and WebKit at desktop and phone sizes. It found one P2: the sticky header was translucent enough for scrolling copy to ghost through in WebKit. The header now uses the opaque Nova page surface; the E2E suite checks the opaque computed surface, horizontal viewport bounds, and scroll position after scrolling to the import record. The refreshed captures show legible navigation/search, a clear textual quarantine state, truthful unknown coverage, and visible phone navigation/action targets. No other P1/P2 was reported in this narrow flow.

This review does not certify live archive parsing or product-wide design quality. The clean/quarantine captures use synthetic test data and show unknown source coverage. The real scanner is local to this development workstation; each owner deployment still requires its own scanner and signature-maintenance qualification.
