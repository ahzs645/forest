#!/usr/bin/env bun

import React, { useCallback } from "react";
import { createCliRenderer, type ScrollBoxRenderable } from "@opentui/core";
import { createRoot, useKeyboard, useTerminalDimensions } from "@opentui/react";

import { useGameFlow } from "./tui/useGameFlow";
import {
  Header,
  Dashboard,
  FieldRadio,
  OptionsPanel,
  AnimationOverlay,
  NameInput,
  ContentView,
} from "./tui/components";

function App({ onExit }: { onExit: () => void }) {
  const {
    mode,
    inputText,
    contentData,
    options,
    selected,
    art,
    animFrame,
    gameState,
    handleKey,
  } = useGameFlow({ onExit });

  const { width: cols, height: rows } = useTerminalDimensions();

  const radio = React.useRef<ScrollBoxRenderable>(null);
  React.useEffect(() => {
    radio.current?.scrollTo(0);
  }, [contentData]);

  // Stable wrapper so useKeyboard never re-subscribes
  const keyRef = React.useRef<(k: any) => void>();
  keyRef.current = handleKey;
  useKeyboard(useCallback((k: any) => {
    const pane = radio.current;
    if (pane && (k.name === "pageup" || k.name === "pagedown")) {
      const page = Math.max(1, pane.height - 1);
      pane.scrollBy(k.name === "pageup" ? -page : page);
      return;
    }
    keyRef.current?.(k);
  }, []));

  const showOpts = mode !== "setup-name" && options.length > 0;

  return (
    <box style={{ flexDirection: "column", width: "100%", height: "100%" }}>
      <Header />

      <box style={{ flexDirection: "row", flexGrow: 1, minHeight: 0 }}>
        <Dashboard gameState={gameState} compact={rows < 32} />

        <box style={{ flexGrow: 1, minWidth: 0, flexDirection: "column" }}>
          <FieldRadio scrollRef={radio} art={cols >= 110 ? art : null}>
            {mode === "setup-name" ? (
              <NameInput inputText={inputText} />
            ) : (
              <ContentView data={contentData} />
            )}
          </FieldRadio>

          {showOpts && <OptionsPanel options={options} selected={selected} />}
        </box>
      </box>

      {animFrame !== null && (
        <AnimationOverlay frame={animFrame} cols={cols} rows={rows} />
      )}
    </box>
  );
}

// ── Renderer bootstrap ───────────────────────────────
let root: ReturnType<typeof createRoot>;

const renderer = await createCliRenderer({
  exitOnCtrlC: false,
  useAlternateScreen: true,
  useMouse: false,
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  root?.unmount();
  renderer.destroy();
  process.exit(0);
}

root = createRoot(renderer);
root.render(<App onExit={shutdown} />);

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
