import { Download } from "lucide-react";
import { useState } from "react";

import { APP_NAME } from "../lib/brand";
import { getInstallInstructions } from "../lib/install";
import { AdaptiveSheet } from "./ui/AdaptiveSheet";
import { Button } from "./ui/Button";

export function InstallAppAction({
  canInstall,
  install,
  className,
}: {
  canInstall: boolean;
  install: () => Promise<boolean>;
  className?: string;
}) {
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [installError, setInstallError] = useState("");
  const instructions = getInstallInstructions();

  const onInstallClick = async () => {
    setInstallError("");
    if (!canInstall) {
      setInstructionsOpen(true);
      return;
    }

    try {
      await install();
    } catch (error) {
      setInstallError(
        error instanceof Error && error.message
          ? error.message
          : "Could not open the install prompt. Use the instructions below.",
      );
      setInstructionsOpen(true);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        className={className}
        leading={<Download className="h-4 w-4" />}
        onClick={() => void onInstallClick()}
      >
        {canInstall ? `Install ${APP_NAME}` : "How to install"}
      </Button>
      <AdaptiveSheet
        open={instructionsOpen}
        onOpenChange={setInstructionsOpen}
        title={instructions.title}
        description="Follow these steps in your browser to add the app to your device."
      >
        {installError ? (
          <p role="alert" className="mb-3 rounded-xl bg-danger-50 p-3 text-[13px] text-danger-700">
            {installError}
          </p>
        ) : null}
        <ol className="list-decimal space-y-3 pl-5 text-[14px] text-ink-secondary">
          {instructions.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {instructions.note ? (
          <p className="mt-4 rounded-xl bg-surface-subtle p-3 text-[13px] text-ink-secondary">
            {instructions.note}
          </p>
        ) : null}
      </AdaptiveSheet>
    </>
  );
}
