import { useEffect } from "react";
import { useRouteError } from "react-router";
import { Button, ErrorState, Page } from "@/components/ui";
import { logError } from "@/lib/log";

/**
 * A screen crashed: the side menu stays, the screen says so plainly and offers a reload, and the
 * error is reported for developers (never the raw error page).
 */
export function ScreenError() {
  const error = useRouteError();
  useEffect(() => {
    logError("Screen crashed", error);
  }, [error]);
  return (
    <Page>
      <ErrorState
        title="This screen couldn't open"
        action={
          <Button variant="primary" onClick={() => window.location.reload()}>
            Reload
          </Button>
        }
      >
        Reload the app. If it keeps happening, tell us what you were doing.
      </ErrorState>
    </Page>
  );
}
