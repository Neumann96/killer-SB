import type { CodeVariables } from "@killer-sb/domain/code";
import { LocalRepository, type Job } from "./index";
export async function codeProjectScope(
  repo: LocalRepository,
  botId: string,
): Promise<string> {
  return (await repo.bot(botId))?.project_id ?? `legacy:${botId}`;
}
export async function readCodeProject(
  repo: LocalRepository,
  scope: string,
): Promise<CodeVariables> {
  const row = await repo.db
    .prepare("SELECT payload FROM code_projects WHERE project_id=?")
    .get(scope);
  return row ? repo.decode(row.payload, `code-project:${scope}`) : {};
}
export async function activeCodeOwner(
  repo: LocalRepository,
  jobId: string,
): Promise<boolean> {
  const owner = await repo.db
    .prepare("SELECT state,session_id,run_id,step FROM jobs WHERE id=?")
    .get(jobId);
  if (!owner || !["pending", "running", "sending"].includes(owner.state))
    return false;
  const session = await repo.session(owner.session_id);
  return Boolean(
    session && session.runId === owner.run_id && session.step === owner.step,
  );
}
export async function claimCodeProject(
  repo: LocalRepository,
  job: Job,
  scope: string,
): Promise<boolean> {
  return repo.transaction(async () => {
    const row = await repo.db
      .prepare("SELECT owner_job FROM code_projects WHERE project_id=?")
      .get(scope);
    if (
      row?.owner_job &&
      row.owner_job !== job.id &&
      (await activeCodeOwner(repo, row.owner_job))
    ) {
      await repo.db
        .prepare("UPDATE jobs SET state='pending',due=? WHERE id=?")
        .run(Date.now() + 250, job.id);
      return false;
    }
    await repo.db
      .prepare(
        "INSERT INTO code_projects VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET owner_job=excluded.owner_job",
      )
      .run(scope, repo.encode({}, `code-project:${scope}`), job.id);
    return true;
  });
}
