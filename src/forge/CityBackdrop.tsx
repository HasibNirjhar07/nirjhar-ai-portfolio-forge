import { useEffect, useRef } from "react";

/**
 * Backdrop behind the 3D character: Manhattan from rooftop height, golden hour in
 * light mode and night in dark mode, plus a corner web. Fixed and purely
 * decorative; the opaque sections scroll over it.
 *
 * Photos are CC0: "Buildings surrounding 5th and 43rd, Midtown Manhattan"
 * (Wikimedia Commons) and wordpress.org/photos/photo/319663ed40, colour graded.
 */

/** Quarter web anchored in the corner at 0,0. */
const makeWeb = (size: number, spokes: number, rings: number) => {
  const pt = (i: number, r: number) => {
    const a = (Math.PI / 2) * (i / (spokes - 1));
    return [Math.cos(a) * r, Math.sin(a) * r] as const;
  };
  const f = (n: number) => n.toFixed(1);
  let d = "";
  for (let i = 0; i < spokes; i++) {
    const [x, y] = pt(i, size);
    d += `M0 0L${f(x)} ${f(y)}`;
  }
  for (let r = 1; r <= rings; r++) {
    const rad = size * Math.pow(r / (rings + 0.6), 1.25);
    for (let i = 0; i < spokes - 1; i++) {
      const [x0, y0] = pt(i, rad);
      const [x1, y1] = pt(i + 1, rad);
      const [cx, cy] = pt(i + 0.5, rad * 0.88); // threads sag toward the anchor
      d += `M${f(x0)} ${f(y0)}Q${f(cx)} ${f(cy)} ${f(x1)} ${f(y1)}`;
    }
  }
  return d;
};
const web = makeWeb(420, 7, 7);

/** Viewport heights of scrolling during which the city is on show. */
const TRAVEL = 5;

const CityBackdrop = () => {
  const photo = useRef<HTMLDivElement>(null);

  // the camera sinks past the towers and drifts sideways as the page scrolls
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const apply = () => {
      raf = 0;
      const p = Math.min(1, window.scrollY / (window.innerHeight * TRAVEL));
      if (photo.current) {
        photo.current.style.transform = `translate3d(${(-2.5 * p).toFixed(3)}%, ${(-15 * p).toFixed(3)}%, 0) scale(${(1 + 0.05 * p).toFixed(4)})`;
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <div className="city" aria-hidden="true">
      <div className="city-photo" ref={photo} />
      <div className="city-haze" />
      <svg className="city-web" viewBox="0 0 420 420">
        <path d={web} fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
};

export default CityBackdrop;
