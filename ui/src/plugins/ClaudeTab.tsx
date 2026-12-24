import { useEffect, useState } from "react";
import { CommandLine } from "./CopyButton.tsx";
import { usePage, type PageValue } from "./PageContext.ts";
import { Dot } from "./StatusDot.tsx";
import type { Status } from "./plugins-model.ts";
import {
  addPluginChange, chosenSkill, claudeSaid, claudeStatusOf, healthLinesOf, heldText, isPluginEntry, listedPlugins, needsOf, removePluginChange, skillChange, skillOptions, SKILL_JOBS,
  type ClaudePlugin, type HealthLine, type Need, type SkillJob,
} from "./claude-model.ts";

/**
 * The Claude plugins tab: the plugins `tickets.plugins` lists and loads into every worker's session, kept apart from the atomaut plugins by its own intro and its own cards. A change is a key
 * of the host file, previewed and saved through the Settings routes; it never touches an atomaut plugin.
 */
export function ClaudeTab() {
  const { answer, controls } = usePage();
  return (
    <div className="plugin-tab plugin-tab-claude">
      <p className="plugin-lede">Listed in <code>tickets.plugins</code> and loaded into every worker's session. Install on the host with <code>claude plugin install &lt;plugin&gt; --scope user</code>.</p>
      {answer.claude.plugins.map((plugin) => <ClaudeCard key={plugin.entry} plugin={plugin} />)}
      {controls ? <AddForm /> : null}
    </div>
  );
}

/**
 * The form that adds a Claude plugin to `tickets.plugins` by its `name@marketplace`. What was typed stays until the plugin is added: a cancelled confirmation or a refusal leaves it to be tried again.
 */
function AddForm() {
  const { answer, changes } = usePage();
  const [entry, setEntry] = useState("");
  const text = entry.trim();
  useEffect(() => {
    if (changes.notice?.kind === "applied" && changes.notice.said === claudeSaid.added(text)) setEntry("");
  }, [changes.notice, text]);
  const draft = addDraftOf({ answer, changes, text });
  return <AddPluginForm entry={entry} setEntry={setEntry} ready={draft.ready} add={draft.add} />;
}

function addDraftOf({ answer, changes, text }: Readonly<{ answer: PageValue["answer"]; changes: PageValue["changes"]; text: string }>) {
  const listed = listedPlugins(answer.claude);
  const ready = isPluginEntry(text) && !listed.includes(text) && !changes.busy;
  const add = () => {
    if (ready) changes.change([addPluginChange(listed, text)], claudeSaid.added(text), answer.bases["host.json"]);
  };
  return { ready, add };
}

function AddPluginForm({ entry, setEntry, ready, add }: Readonly<{ entry: string; setEntry: (entry: string) => void; ready: boolean; add: () => void }>) {
  return (
    <form className="plugin-add" onSubmit={(event) => { event.preventDefault(); add(); }}>
      <label className="plugin-add-field">
        <span className="visually-hidden">Plugin to add, as name@marketplace</span>
        <input type="text" className="plugin-add-input" placeholder="name@marketplace" value={entry} onChange={(event) => setEntry(event.target.value)} />
      </label>
      <button type="submit" className="primary primary-small" disabled={!ready}>Add Claude plugin</button>
    </form>
  );
}

function ClaudeCard({ plugin }: Readonly<{ plugin: ClaudePlugin }>) {
  const { answer, instance, controls, changes } = usePage();
  const status = claudeStatusOf(plugin, instance);
  const remove = () => changes.change([removePluginChange(listedPlugins(answer.claude), plugin.entry)], claudeSaid.removed(plugin.entry), answer.bases["host.json"]);
  return (
    <section className="plugin-card" aria-label={plugin.name}>
      <ClaudeHead plugin={plugin} status={status} />
      <ClaudeBody plugin={plugin} controls={controls} busy={changes.busy} remove={remove} />
    </section>
  );
}

function ClaudeHead({ plugin, status }: Readonly<{ plugin: ClaudePlugin; status: Status }>) {
  return (
    <div className="plugin-claude-head">
      <span className="plugin-claude-name">{plugin.name}</span>
      {plugin.contract === null ? null : <span className="plugin-chip">contract {plugin.contract.contract}</span>}
      {plugin.contract === null ? null : <span className="plugin-chip">agent-org {plugin.contract.agentOrg}</span>}
      <span className="plugin-spacer" />
      <span className={`plugin-status tone-text-${status.tone}`}><Dot tone={status.tone} />{status.text}</span>
    </div>
  );
}

function ClaudeBody({ plugin, controls, busy, remove }: Readonly<{ plugin: ClaudePlugin; controls: boolean; busy: boolean; remove: () => void }>) {
  return (
    <div className="plugin-claude-body">
      <Health plugin={plugin} />
      <Skills plugin={plugin} />
      <Needs plugin={plugin} />
      {controls ? <ClaudeActions busy={busy} remove={remove} /> : null}
    </div>
  );
}

function ClaudeActions({ busy, remove }: Readonly<{ busy: boolean; remove: () => void }>) {
  return (
    <div className="plugin-actions">
      <button type="button" className="ghost" disabled={busy} onClick={remove}>Remove from workers</button>
      <span className="plugin-lock">Stops loading it into new runs. It stays installed.</span>
    </div>
  );
}

/**
 * What a Claude plugin's health says, line by line: whether workers get it, then each way its contract and this machine disagree.
 * @param props the plugin to check
 * @param props.plugin the Claude plugin, with its contract
 */
function Health({ plugin }: Readonly<{ plugin: ClaudePlugin }>) {
  const { answer, instance } = usePage();
  return (
    <div className="plugin-section">
      <div className="plugin-subhead">Health</div>
      {healthLinesOf(plugin, instance, answer.claude).map((line) => <HealthCheck key={line.text} line={line} />)}
    </div>
  );
}

function HealthCheck({ line }: Readonly<{ line: HealthLine }>) {
  return (
    <div className={`plugin-check tone-text-${line.tone}`}>
      <span className="plugin-check-dot"><Dot tone={line.tone} /></span>
      <div className="plugin-check-text">
        {line.text}
        {line.fix === null ? null : <div className="plugin-check-fix"><CommandLine label="Fix:" text={line.fix} what="fix" /></div>}
      </div>
    </div>
  );
}

/**
 * "Which skill does each job": the jobs this plugin's contract provides a skill for, and the plan file its planner writes.
 * @param props the plugin whose skills are chosen
 * @param props.plugin the Claude plugin, with its contract
 */
function Skills({ plugin }: Readonly<{ plugin: ClaudePlugin }>) {
  const jobs = SKILL_JOBS.filter((job) => skillOptions(job, plugin).length > 0);
  if (jobs.length === 0 && plugin.contract?.provides.planner?.planFile === undefined) return null;
  return (
    <div className="plugin-section">
      <div className="plugin-subhead">Which skill does each job</div>
      <SkillRows jobs={jobs} plugin={plugin} />
    </div>
  );
}

function SkillRows({ jobs, plugin }: Readonly<{ jobs: readonly SkillJob[]; plugin: ClaudePlugin }>) {
  return (
    <div className="plugin-rows">
      {jobs.map((job) => <SkillSelect key={job.point} job={job} plugin={plugin} />)}
      <PlanFileRow plugin={plugin} />
    </div>
  );
}

function PlanFileRow({ plugin }: Readonly<{ plugin: ClaudePlugin }>) {
  const planFile = plugin.contract?.provides.planner?.planFile;
  if (planFile === undefined) return null;
  return (
    <div className="plugin-job">
      <div><span className="settings-label settings-label-block">Plan file name</span><span className="plugin-job-words">What this plugin's planner writes. Must match <code>tickets.plan</code>.</span></div>
      <code className="plugin-value">{planFile}</code>
    </div>
  );
}

/**
 * The select that names the skill doing a job: its choices are what the contract provides there. A key that names no single skill of this plugin shows its text instead.
 * @param props the job and the plugin it is chosen for
 * @param props.job the job whose skill is chosen
 * @param props.plugin the Claude plugin, with its contract
 */
function SkillSelect({ job, plugin }: Readonly<{ job: SkillJob; plugin: ClaudePlugin }>) {
  const { view } = usePage();
  const text = heldText(view, job.key);
  const chosen = chosenSkill(job, text, plugin);
  const id = `skill-${job.point}-${plugin.name}`;
  return (
    <div className="plugin-job">
      <label htmlFor={id}><span className="settings-label settings-label-block">{job.label}</span><span className="plugin-job-words">{job.words}</span></label>
      <SkillControl job={job} plugin={plugin} text={text} chosen={chosen} id={id} />
    </div>
  );
}

function SkillControl({ job, plugin, text, chosen, id }: Readonly<{ job: SkillJob; plugin: ClaudePlugin; text: string | null; chosen: string | null; id: string }>) {
  const { view, viewWords } = usePage();
  if (view === null) return <span className="plugin-value">{viewWords}</span>;
  if (job.point === "writer" && chosen === null) return <code className="plugin-value">{text ?? "Not set"}</code>;
  return <SkillPicker job={job} plugin={plugin} text={text} chosen={chosen} id={id} />;
}

function SkillPicker({ job, plugin, text, chosen, id }: Readonly<{ job: SkillJob; plugin: ClaudePlugin; text: string | null; chosen: string | null; id: string }>) {
  const { answer, controls, changes } = usePage();
  const provided = skillOptions(job, plugin);
  const options = chosen === null || provided.includes(chosen) ? provided : [chosen, ...provided];
  const pick = (skill: string) => changes.change([skillChange(job, text, { plugin, skill })], claudeSaid.skill(job, skill), answer.bases["host.json"]);
  return (
    <select id={id} className="settings-select" value={chosen ?? ""} disabled={!controls || changes.busy} onChange={(event) => pick(event.target.value)}>
      {chosen === null ? <option value="">Not set</option> : null}
      {options.map((skill) => <option key={skill} value={skill}>{skill}</option>)}
    </select>
  );
}

/**
 * "Needs from this machine": each connector and command the contract needs, and whether this machine has it.
 * @param props the plugin whose needs are listed
 * @param props.plugin the Claude plugin, with its contract
 */
function Needs({ plugin }: Readonly<{ plugin: ClaudePlugin }>) {
  const { instance } = usePage();
  const needs = needsOf(plugin, instance);
  if (needs.length === 0) return null;
  return (
    <div className="plugin-section">
      <div className="plugin-subhead">Needs from this machine</div>
      <div className="plugin-rows">{needs.map((need) => <NeedRow key={`${need.label}|${need.value}`} need={need} />)}</div>
    </div>
  );
}

function NeedRow({ need }: Readonly<{ need: Need }>) {
  return (
    <div className="plugin-job">
      <div><span className="settings-label settings-label-block">{need.label}</span><code className="plugin-value">{need.value}</code></div>
      <span className={`plugin-status tone-text-${need.tone}`}><Dot tone={need.tone} />{need.text}</span>
    </div>
  );
}
