import "server-only";
import type { SceneId } from "@/lib/ads";

// Scene recipes (ad quality Q2, Kai 12-05). The ad copy picks one per ad from SCENE_IDS, and its
// scene text replaces the generic "product in use" line of the image prompt, so the 4 ads differ and
// each kind of product gets a framing that suits it. The fidelity, people and no-text lines of
// scenePrompt stay the same for every recipe, and so does the real-life size line (Q3). `placement`
// replaces the centering line and `surround` the line about what's above and below the product, for
// recipes whose framing they contradict. The wording is product judgment: Kai edits it in review.

export type SceneRecipe = {
  /** One line for the ad copy prompt: which products this recipe suits. */
  useWhen: string;
  /** The image prompt's scene line, with the ad's angle in it. */
  scene: (angle: string) => string;
  placement?: string;
  /** Replaces the "wall or sky above, table or floor below" line (a top-down view has neither). */
  surround?: string;
};

export const SCENES: Record<SceneId, SceneRecipe> = {
  "in-hand": {
    useWhen: "small items held in one hand: phone cases, cups, bottles, cosmetics",
    scene: (angle) =>
      `Scene: a close-up of a hand holding the product at chest height, against a softly blurred everyday background that fits this idea: ${angle}. Show the hand and wrist only, no face. Natural light, shallow depth of field, photographic.`,
  },
  "flat-lay": {
    useWhen: "small items, sets and accessories that look best from above (not rugs or furniture)",
    scene: (angle) =>
      `Scene: the product laid flat and seen from directly above on a styled surface that fits this idea: ${angle}, with two or three related props beside it. No people. Soft, even daylight, photographic.`,
    surround: "Around the product, the surface it lies on continues to the edges of the frame, plain near the top and the bottom (a headline is added at the top later).",
  },
  "on-surface": {
    useWhen: "small things that stand or sit: bags, mugs, bottles, home goods, food and drink (not rugs or furniture)",
    scene: (angle) =>
      `Scene: the product standing on a table, desk or counter in a real room that fits this idea: ${angle}, seen at eye level, with the room softly blurred behind it. Natural light, photographic.`,
  },
  "worn-close-up": {
    useWhen: "earrings and piercings, rings, bracelets, watches, socks and shoes",
    scene: (angle) =>
      `Scene: a tight close-up of the product worn where it is actually worn: earrings and piercings on an ear (the ear only, no face), rings on a finger, bracelets and watches on a wrist, socks and shoes on feet, in a setting that fits this idea: ${angle}, framed on that part of the body only. Natural light, shallow depth of field, photographic.`,
  },
  "in-room": {
    useWhen: "large products: rugs, furniture, lighting, bedding (always this scene for them)",
    scene: (angle) =>
      `Scene: the product in place in a real room that fits this idea: ${angle}, seen from a few steps back. Natural light, photographic, premium interior look.`,
    placement: "Show the whole product in the middle of the frame, in sharp focus, seen from far enough back that floor or wall shows above and below it.",
  },
};
