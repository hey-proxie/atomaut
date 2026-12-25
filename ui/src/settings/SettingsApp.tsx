import { ShellFrame } from "../shell/ShellFrame.tsx";
import { ShellProvider } from "../shell/ShellProvider.tsx";
import { SettingsPage } from "./SettingsPage.tsx";
import type { SettingsAppProps } from "./SettingsApp.types.ts";

/** The island of the Models, Workers and Machine routes: the shell and, inside it, the Settings page of that section. `fetchWith` is for a test; the page uses the browser's.
 * @param props the section to draw and an optional fetch
 * @param props.section the Settings page drawn inside the shell
 * @param props.fetchWith the fetch the page reads through, instead of the browser's
 */
export function SettingsApp({ section, fetchWith }: SettingsAppProps) {
  return (
    <ShellProvider {...(fetchWith === undefined ? {} : { fetchWith })}>
      <ShellFrame page={section}>
        <SettingsPage section={section} />
      </ShellFrame>
    </ShellProvider>
  );
}
