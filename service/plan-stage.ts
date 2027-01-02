// Add to plan against the real herdr-task and two fake planners (test/plan_stage.py), for the window's and the web's tests.
import { join } from "node:path";

type Place = { ref: string; folder: string };
export type Left = { private: [string, string][]; public: [string, string][]; all: string };

export async function planStage() {
  const proc = Bun.spawn(["python3", join(import.meta.dir, "..", "test", "plan_stage.py")], { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  const reader = proc.stdout.getReader(), decode = new TextDecoder();
  let kept = "";
  const line = async () => {
    while (!kept.includes("\n")) {
      const { done, value } = await reader.read();
      if (done) throw new Error("plan_stage.py ended");
      kept += decode.decode(value, { stream: true });
    }
    const at = kept.indexOf("\n"), said = kept.slice(0, at);
    kept = kept.slice(at + 1);
    return JSON.parse(said);
  };
  const at = (await line()) as { tool: string; title: string; brief: string; private: Place; public: Place };
  return { ...at,
    /** every card made, and every text that reached either planner */
    left: async (): Promise<Left> => { proc.stdin.write("\n"); proc.stdin.flush(); return line(); },
    end: async () => { proc.stdin.end(); await proc.exited; } };
}
