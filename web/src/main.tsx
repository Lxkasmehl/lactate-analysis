import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { TrackViews } from "./track";
import "./index.css";
import { useTheme } from "./theme";
import { ThemeContext } from "./themeContext";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

function Root() {
  const [theme, setTheme] = useTheme();
  return (
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <TrackViews />
          <App theme={theme} setTheme={setTheme} />
        </BrowserRouter>
      </QueryClientProvider>
    </ThemeContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
