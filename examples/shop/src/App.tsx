import { createFlagHooks, ErrorBoundary } from "@rishav-bhardwaz/pulse-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { FLAGS } from "./flags.ts";
import { Link, usePath, useRoute } from "./router.tsx";

const { useFlag } = createFlagHooks(FLAGS);

const Settings = lazy(() => import("./Settings.tsx"));
const DEPLOYMENT = import.meta.env.VITE_DEPLOYMENT ?? "dev";

function Bomb(): never {
  throw new TypeError("Cannot read properties of undefined (reading 'items')");
}

/** Busy-waits: a stand-in for an expensive event handler. */
function block(ms: number) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // spin
  }
}

function Home() {
  const [banner, setBanner] = useState(false);
  const [broken, setBroken] = useState(false);
  const [count, setCount] = useState(0);
  const checkout = useFlag("checkout");
  useEffect(() => {
    // A late banner without reserved space: a layout shift.
    const t = setTimeout(() => setBanner(true), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <section>
      {banner && <div className="banner">Free delivery this week</div>}
      <img className="hero" src="/hero.svg" width={1200} height={600} alt="Winter sale" />
      <p>
        Checkout: <span data-testid="checkout-variant">{checkout}</span>
      </p>
      <button
        type="button"
        data-pulse="slow-add-to-cart"
        onClick={() => {
          block(300);
          setCount((c) => c + 1);
        }}
      >
        Add to cart ({count})
      </button>
      <ErrorBoundary
        name="recommendations"
        fallback={<p data-testid="fallback">Recommendations are unavailable</p>}
      >
        {broken ? <Bomb /> : null}
        <button type="button" onClick={() => setBroken(true)}>
          Show recommendations
        </button>
      </ErrorBoundary>
    </section>
  );
}

export function App() {
  const [path, navigate] = usePath();
  useRoute(path);
  const order = /^\/orders\/([^/]+)$/.exec(path)?.[1];
  return (
    <>
      <nav>
        <Link to="/" navigate={navigate}>
          Home
        </Link>
        <Link to="/orders/42" navigate={navigate}>
          Order 42
        </Link>
        <Link to="/settings" navigate={navigate}>
          Settings
        </Link>
        <span data-testid="build">{DEPLOYMENT}</span>
      </nav>
      <main>
        <ErrorBoundary
          name="page"
          resetKeys={[path]}
          fallback={<p data-testid="page-error">This page failed to load</p>}
        >
          <Suspense fallback={<p>Loading…</p>}>
            {path === "/settings" ? (
              <Settings />
            ) : order ? (
              <h1 data-testid="order">Order {order}</h1>
            ) : (
              <Home />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>
    </>
  );
}
