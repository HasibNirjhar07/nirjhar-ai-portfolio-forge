import { Component, Suspense, useEffect, useState, type ReactNode } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { PerformanceMonitor, useGLTF } from "@react-three/drei";
import { EffectComposer, Bloom } from "@react-three/postprocessing";
import { useTheme } from "@/context/ThemeContext";
import { modelUrl, type Palette } from "./model";
import { SpiderMan } from "./SpiderMan";
import { avatarState, markSceneReady, pointer } from "../store";

const palettes: Record<"dark" | "light", Palette> = {
  dark: { key: "#fff4ea", rimA: "#ff3347", rimB: "#3f7dff", stone: "#0f1526", stoneTrim: "#1a2238", web: "#eef3ff" },
  light: { key: "#ffffff", rimA: "#ff6b78", rimB: "#6ea0ff", stone: "#6f685c", stoneTrim: "#857d6f", web: "#5b6479" },
};

/** If the model can't load (offline, blocked), the page carries on without it. */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    markSceneReady();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Phones and tablets get a lighter pipeline: no post-processing (native MSAA
 * instead), lower pixel ratio and a 30fps cap. Decided once at mount.
 */
const isLite = () =>
  window.matchMedia("(max-width: 1024px), (pointer: coarse)").matches ||
  (navigator.hardwareConcurrency ?? 8) <= 4;

// start the download with this chunk instead of waiting for the canvas to mount
useGLTF.preload(modelUrl(isLite()), false, true);

/**
 * Drives a `frameloop="demand"` canvas at a fixed rate, so 120/144Hz screens
 * don't render the avatar two or three times more often than it needs.
 */
const FrameCap = ({ fps }: { fps: number }) => {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const step = 1000 / fps;
    let last = 0;
    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < step - 2) return;
      last = now;
      invalidate();
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [fps, invalidate]);
  return null;
};

const AvatarScene = () => {
  const { theme } = useTheme();
  const dark = theme === "dark";
  const [companion, setCompanion] = useState(false);
  const [lite] = useState(isLite);
  const maxDpr = lite ? 1.25 : 1.5;
  const [dpr, setDpr] = useState(maxDpr);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", move, { passive: true });

    // as the companion he is drawn above the sections instead of behind them
    let raf = 0;
    let last = avatarState.companion;
    const poll = () => {
      if (avatarState.companion !== last) {
        last = avatarState.companion;
        setCompanion(last);
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => {
      window.removeEventListener("pointermove", move);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className={`avatar-stage${companion ? " is-companion" : ""}`} aria-hidden="true">
      <Canvas
        frameloop="demand"
        dpr={dpr}
        camera={{ position: [0, 0.5, 8.5], fov: 28 }}
        // the composer does its own multisampling on desktop, so the default
        // framebuffer only needs MSAA when there is no composer
        gl={{ antialias: lite, alpha: true, powerPreference: "high-performance", stencil: false }}
        // no tone mapping, so the suit colours match with and without the composer
        flat
        onCreated={({ camera }) => camera.lookAt(0, 0.5, 0)}
      >
        <FrameCap fps={lite ? 30 : 60} />
        {/* step resolution down if the GPU can't keep up, back up when it can */}
        <PerformanceMonitor
          bounds={() => (lite ? [22, 28] : [45, 57])}
          onDecline={() => setDpr((d) => Math.max(1, +(d - 0.25).toFixed(2)))}
          onIncline={() => setDpr((d) => Math.min(maxDpr, +(d + 0.25).toFixed(2)))}
          flipflops={3}
          onFallback={() => setDpr(1)}
        />
        <Suspense fallback={null}>
          <SceneBoundary>
            <SpiderMan palette={dark ? palettes.dark : palettes.light} dark={dark} lite={lite} />
          </SceneBoundary>
        </Suspense>
        {!lite && (
          <EffectComposer multisampling={2}>
            <Bloom mipmapBlur intensity={dark ? 0.6 : 0.3} luminanceThreshold={1} luminanceSmoothing={0.2} />
          </EffectComposer>
        )}
      </Canvas>
    </div>
  );
};

export default AvatarScene;
