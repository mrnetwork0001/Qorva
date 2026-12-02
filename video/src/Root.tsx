import React from "react";
import { Composition, Still } from "remotion";
import { Film } from "./Film";
import { T } from "./timing";
import { Poster } from "./Poster";
import { Thumb } from "./Thumb";

export const Root: React.FC = () => (
  <>
    <Composition id="Qorva" component={Film} durationInFrames={T.totalFrames} fps={T.fps} width={1920} height={1080} />
    <Still id="Poster" component={Poster} width={1920} height={1080} />
    <Still id="Thumb" component={Thumb} width={1920} height={1080} />
  </>
);
