import { msg, T, useGT, useMessages } from "gt-react";
import { AppWindowIcon } from "lucide-react";
import { createContext, use, useRef, useState, type ReactNode } from "react";

import {
  updateClientSettings,
  useClientSettings,
  useClientSettingsHydrated,
} from "~/hooks/useSettings";

import { HiddenThreadContext } from "../chat/backgroundThread";
import { Button } from "../ui/button";
import { Dialog, DialogAction, DialogDescription } from "../ui/dialog";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "../ui/wizard";
import { DesignTourScene, type DesignTourStep } from "./DesignTourScene";

const STEPS = [
  msg({ context: "design tour step: save screens of your app to the canvas" })`Save`,
  msg({ context: "design tour step: ask agents for changes" })`Ask`,
  msg({ context: "design tour step: compare variations" })`Compare`,
  msg({ context: "design tour step: build the chosen design" })`Build`,
] as const;
const LAST_STEP = 3;

/** Shows the tour again on this canvas only. Null where there is no tour to show. */
export const ReplayDesignTourContext = createContext<(() => void) | null>(null);

/** Shows how T3 Design works the first time somebody who can use it opens a canvas. */
export function DesignTour(props: {
  /** Whether the canvas is ready, and theirs to change. */
  readonly enabled: boolean;
  readonly onOpenApp: () => void;
  readonly children: ReactNode;
}) {
  // A dialog would show over the Settings page that covers the thread.
  const enabled = !use(HiddenThreadContext) && props.enabled;
  const hydrated = useClientSettingsHydrated();
  const seen = useClientSettings((settings) => settings.designTourSeen);
  const [replaying, setReplaying] = useState(false);
  const close = () => {
    setReplaying(false);
    if (!seen) void updateClientSettings({ designTourSeen: true });
  };
  return (
    <ReplayDesignTourContext value={enabled ? () => setReplaying(true) : null}>
      {props.children}
      <Dialog
        open={enabled && hydrated && (replaying || !seen)}
        onOpenChange={(open) => !open && close()}
      >
        <WizardPopup>
          <TourSteps
            onClose={close}
            onOpenApp={() => {
              close();
              props.onOpenApp();
            }}
          />
        </WizardPopup>
      </Dialog>
    </ReplayDesignTourContext>
  );
}

function TourSteps(props: { readonly onClose: () => void; readonly onOpenApp: () => void }) {
  const gt = useGT();
  const messages = useMessages();
  const nextRef = useRef<HTMLButtonElement>(null);
  const [step, setStep] = useState<DesignTourStep>(0);
  const copy: Record<DesignTourStep, { readonly title: string; readonly body: ReactNode }> = {
    0: {
      title: gt`Start from the app you have`,
      body: (
        <T>
          Open <strong>Your app</strong>, go to a screen and choose{" "}
          <strong>Save this screen</strong>. It lands on the canvas as a real page that you and your
          agents can edit.
        </T>
      ),
    },
    1: {
      title: gt`Point at what should change`,
      body: (
        <T>
          Select a screen, or double-click one part of it, and say what you want. Each request can
          be its own agent, so you can ask for the next change while the first is being drawn.
        </T>
      ),
    },
    2: {
      title: gt`Compare ideas side by side`,
      body: (
        <T>
          <strong>Variations</strong> draws more options next to the one you selected. Star the ones
          you like. Earlier versions are kept, so you can always go back.
        </T>
      ),
    },
    3: {
      title: gt`Build the one you pick`,
      body: (
        <T>
          Drawing never changes your project. When a design is ready, select it and choose{" "}
          <strong>Build</strong>, and an agent makes it with your own components.
        </T>
      ),
    },
  };
  const { title, body } = copy[step];
  return (
    <>
      <WizardHeader title={gt`Welcome to T3 Design`}>
        <WizardSteps
          steps={STEPS.map((label) => messages(label))}
          currentStep={step}
          onStepChange={(next) => setStep(next as DesignTourStep)}
        />
      </WizardHeader>
      <WizardPanel>
        <div className="space-y-4 text-sm">
          <DesignTourScene step={step} />
          {/* As tall as most steps need, so the buttons stay under the pointer. */}
          <div className="min-h-24 space-y-2 sm:min-h-22" aria-live="polite">
            <h3 className="font-medium">{title}</h3>
            <DialogDescription>{body}</DialogDescription>
          </div>
        </div>
      </WizardPanel>
      <WizardFooter
        leading={
          step === 0 ? (
            <Button key="skip" variant="ghost" onClick={props.onClose}>
              <T>Skip tour</T>
            </Button>
          ) : (
            <Button
              key="back"
              variant="outline"
              onClick={() => {
                // The first step has no Back to keep the focus on.
                if (step === 1) nextRef.current?.focus();
                setStep((step - 1) as DesignTourStep);
              }}
            >
              <T context="button, returns to the previous step">Back</T>
            </Button>
          )
        }
      >
        {step === LAST_STEP ? (
          <Button key="canvas" variant="outline" onClick={props.onClose}>
            <T>Go to the canvas</T>
          </Button>
        ) : null}
        <DialogAction
          key="next"
          ref={nextRef}
          onClick={
            step === LAST_STEP ? props.onOpenApp : () => setStep((step + 1) as DesignTourStep)
          }
        >
          {step === LAST_STEP ? (
            <>
              <AppWindowIcon />
              <T>Open your app</T>
            </>
          ) : (
            <T context="button, goes to the next step">Next</T>
          )}
        </DialogAction>
      </WizardFooter>
    </>
  );
}
