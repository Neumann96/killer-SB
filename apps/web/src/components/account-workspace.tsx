"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, LoaderCircle, LogOut, Plus, Users, X } from "lucide-react";
import { passwordPolicyError } from "@killer-sb/domain/password-policy";
import {
  editorPermissions,
  viewerPermissions,
  type Account,
  type Member,
  type Permissions,
  type Project,
} from "@killer-sb/domain/collaboration";
import {
  api,
  CollaborationClient,
  collaborationClient,
} from "@/lib/collaboration-client";
import { LEGACY_STORAGE_KEY, STORAGE_KEY } from "@/lib/editor-store";
import { FlowbotWorkspace } from "./flowbot-workspace";
import { Dialog } from "./ui";

const labels: Record<keyof Permissions, string> = {
  edit: "Редактирование воронок",
  publish: "Публикация и запуск",
  bots: "Управление ботами",
  members: "Управление участниками",
};
function Members({ project, onClose }: { project: Project; onClose(): void }) {
  const [members, setMembers] = useState<Member[]>([]),
    [email, setEmail] = useState(""),
    [permissions, setPermissions] = useState<Permissions>(editorPermissions);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ members: Member[] }>(`projects/${project.id}/members`)
      .then((data) => setMembers(data.members))
      .catch((error) => setError(error.message));
  }, [project.id]);
  async function change(email: string, permissions: Permissions | null) {
    setBusy(true);
    setError("");
    try {
      const data = await api<{ members: Member[] }>(
        `projects/${project.id}/members`,
        { email, permissions },
      );
      setMembers(data.members);
      setEmail("");
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Не удалось изменить доступ.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Участники проекта"
      onClose={onClose}
      className="members-dialog"
    >
      <div className="dialog-content">
        <p className="dialog-description">
          Добавьте человека по email его аккаунта flowbot.
        </p>
        <div className="members-list">
          {members.map((member) => (
            <div className="member" key={member.id}>
              <div className="member-heading">
                <span className="account-avatar">{member.name[0]}</span>
                <div>
                  <strong>{member.name}</strong>
                  <small>{member.email}</small>
                </div>
                {member.owner ? (
                  <small className="owner-label">Владелец</small>
                ) : (
                  <button
                    className="icon-button"
                    aria-label={`Убрать ${member.name}`}
                    disabled={busy}
                    onClick={() => void change(member.email, null)}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
              {!member.owner && (
                <div className="permission-grid">
                  {Object.entries(labels).map(([key, label]) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={member.permissions[key as keyof Permissions]}
                        disabled={busy}
                        onChange={(event) =>
                          void change(member.email, {
                            ...member.permissions,
                            [key]: event.target.checked,
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <form
          className="invite-form"
          onSubmit={(event) => {
            event.preventDefault();
            void change(email, permissions);
          }}
        >
          <label className="editor-label" htmlFor="member-email">
            Email участника
          </label>
          <input
            id="member-email"
            type="email"
            placeholder="name@company.com"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <div className="access-presets">
            <button
              type="button"
              className="button"
              onClick={() => setPermissions(viewerPermissions)}
            >
              Наблюдатель
            </button>
            <button
              type="button"
              className="button"
              onClick={() => setPermissions(editorPermissions)}
            >
              Редактор
            </button>
          </div>
          <div className="permission-grid">
            {Object.entries(labels).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={permissions[key as keyof Permissions]}
                  onChange={(event) =>
                    setPermissions({
                      ...permissions,
                      [key]: event.target.checked,
                    })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="button button-dark"
            disabled={busy || !email.trim()}
          >
            <Plus size={15} />
            Добавить участника
          </button>
        </form>
      </div>
    </Dialog>
  );
}

export function AccountWorkspace({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Account | null>(null),
    [configured, setConfigured] = useState(true),
    [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null),
    [ready, setReady] = useState(false),
    [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<"login" | "register">("login"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [projectMenu, setProjectMenu] = useState(false),
    [members, setMembers] = useState(false),
    [title, setTitle] = useState("");
  function accept(data: { user: Account; projects: Project[] }) {
    setUser(data.user);
    setProjects(data.projects);
    const remembered = localStorage.getItem(`flowbot:project:${data.user.id}`);
    setProject(
      data.projects.find((project) => project.id === remembered) ??
        data.projects[0] ??
        null,
    );
  }
  useEffect(() => {
    let cancelled = false;
    api<{ user: Account | null; configured: boolean; projects: Project[] }>(
      "auth",
    )
      .then((data) => {
        if (cancelled) return;
        setConfigured(data.configured);
        setMode(data.configured ? "login" : "register");
        if (data.user) accept({ user: data.user, projects: data.projects });
      })
      .catch((error) => {
        if (!cancelled) setError(error.message);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!project || !user) return;
    let cancelled = false,
      client: CollaborationClient | undefined;
    setLoaded(false);
    setError("");
    (async () => {
      let activeId: string | undefined;
      if (project.legacyImport && project.ownerId === user.id) {
        const raw =
          localStorage.getItem(STORAGE_KEY) ??
          localStorage.getItem(LEGACY_STORAGE_KEY);
        if (raw) {
          try {
            const data = await api<{ activeId: string }>(
              `projects/${project.id}/import`,
              JSON.parse(raw),
            );
            activeId = data.activeId;
          } catch (error) {
            if (!(error instanceof Error && error.message.includes("уже")))
              throw error;
          }
        }
      }
      if (cancelled) return;
      client = new CollaborationClient(user, project);
      await client.start(activeId);
      if (!cancelled) {
        setLoaded(true);
        localStorage.setItem(`flowbot:project:${user.id}`, project.id);
      }
    })().catch((error) => {
      if (!cancelled) setError(error.message);
    });
    return () => {
      cancelled = true;
      client?.stop();
    };
  }, [project?.id, user?.id]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if(mode==="register"){
        const error=passwordPolicyError(String(values.get("password")??""));
        if(error)throw new Error(error);
      }
      accept(
        await api<{ user: Account; projects: Project[] }>(
          `auth/${mode}`,
          Object.fromEntries(values),
        ),
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось войти.");
    } finally {
      setBusy(false);
    }
  }
  async function switchProject(next: Project) {
    setError("");
    try {
      await collaborationClient()?.leave();
      setProject(next);
      setProjectMenu(false);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Дождитесь сохранения изменений.",
      );
    }
  }
  async function createProject(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await api<{ project: Project }>("projects", { title });
      setProjects((current) => [...current, data.project]);
      setTitle("");
      await switchProject(data.project);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Не удалось создать проект.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    try {
      await collaborationClient()?.leave();
      await api("auth/logout", {});
      setUser(null);
      setProject(null);
      setLoaded(false);
      setProjectMenu(false);
      setConfigured(true);
      setMode("login");
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Дождитесь сохранения изменений.",
      );
    }
  }
  if (!ready)
    return (
      <div className="account-loading">
        <LoaderCircle className="spin" size={22} />
      </div>
    );
  if (!user)
    return (
      <main className="auth-page">
        <div className="auth-intro">
          <a className="auth-brand" href="/">
            flowbot<span>.</span>
          </a>
          <h1>
            От идеи
            <br />
            до первого диалога.
          </h1>
          <p>
            Ваши воронки. Ваша команда.
            <br />
            Один рабочий процесс.
          </p>
          <div className="auth-flow-art">
            <i />
            <span />
            <i />
            <span />
            <i />
          </div>
        </div>
        <section className="auth-form-wrap">
          <form onSubmit={submit} className="auth-form">
            <small>FLOWBOT / WORKSPACE</small>
            <h2>
              {mode === "register"
                ? configured
                  ? "Создать аккаунт"
                  : "Ваше рабочее пространство"
                : "С возвращением"}
            </h2>
            <p>
              {mode === "register"
                ? "Создавайте проекты и работайте вместе с командой."
                : "Войдите, чтобы продолжить работу."}
            </p>
            {mode === "register" && (
              <label>
                Имя
                <input
                  name="name"
                  autoComplete="name"
                  required
                  maxLength={80}
                />
              </label>
            )}
            <label>
              Email
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
              />
            </label>
            <label>
              Пароль
              <input
                name="password"
                type="password"
                autoComplete={
                  mode === "register" ? "new-password" : "current-password"
                }
                required
                minLength={mode === "register" ? 15 : 1}
                maxLength={256}
              />
            </label>
            {mode === "register" && (
              <small>Не менее 15 символов — можно использовать фразу</small>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button className="button button-dark auth-submit" disabled={busy}>
              {busy ? (
                <LoaderCircle className="spin" size={17} />
              ) : (
                <>
                  {mode === "register" ? "Создать аккаунт" : "Войти"}
                  <ArrowRight size={17} />
                </>
              )}
            </button>
            <button
              type="button"
              className="auth-switch"
              onClick={() => {
                setMode(mode === "login" ? "register" : "login");
                setError("");
              }}
            >
              {mode === "login"
                ? "Нет аккаунта? Зарегистрироваться"
                : "Уже есть аккаунт? Войти"}
            </button>
          </form>
        </section>
      </main>
    );
  const chooser = (
    <div className="dialog-content">
      <div className="project-list">
        {projects.map((item) => (
          <button
            key={item.id}
            onClick={() => void switchProject(item)}
            className={item.id === project?.id ? "selected" : ""}
          >
            <span className="project-avatar">{item.title[0]}</span>
            <span>
              <strong>{item.title}</strong>
              <small>
                {item.ownerId === user.id
                  ? "Владелец"
                  : item.permissions.edit
                    ? "Редактор"
                    : "Наблюдатель"}
              </small>
            </span>
            <ArrowRight size={17} />
          </button>
        ))}
      </div>
      {project?.permissions.members && (
        <button
          className="button"
          onClick={() => {
            setMembers(true);
            setProjectMenu(false);
          }}
        >
          <Users size={16} />
          Участники и доступ
        </button>
      )}
      <form className="new-project-form" onSubmit={createProject}>
        <label className="editor-label" htmlFor="project-title">
          Новый проект
        </label>
        <div>
          <input
            id="project-title"
            required
            maxLength={100}
            placeholder="Название проекта"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <button
            className="button button-dark"
            disabled={busy || !title.trim()}
          >
            <Plus size={16} />
            Создать
          </button>
        </div>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="account-menu-footer">
        <span>
          {user.name}
          <small>{user.email}</small>
        </span>
        <button className="button" onClick={() => void logout()}>
          <LogOut size={15} />
          Выйти
        </button>
      </div>
    </div>
  );
  if (!project)
    return (
      <main className="project-onboarding">
        <div>
          <div className="auth-brand">
            flowbot<span>.</span>
          </div>
          <h1>Начнём с проекта</h1>
          <p>Проект объединяет воронки, ботов и вашу команду.</p>
          {chooser}
        </div>
      </main>
    );
  return (
    <>
      {loaded ? (
        <FlowbotWorkspace
          onProjects={() => {
            api<{ projects: Project[] }>("projects")
              .then((data) => setProjects(data.projects))
              .catch(() => {});
            setProjectMenu(true);
          }}
        >
          {children}
        </FlowbotWorkspace>
      ) : (
        <div className="account-loading">
          {error ? (
            <div>
              <p role="alert">{error}</p>
              <button className="button" onClick={() => setProjectMenu(true)}>
                Мои проекты
              </button>
            </div>
          ) : (
            <>
              <LoaderCircle className="spin" size={22} />
              <span>Открываем проект</span>
            </>
          )}
        </div>
      )}
      {projectMenu && (
        <Dialog title="Мои проекты" onClose={() => setProjectMenu(false)}>
          {chooser}
        </Dialog>
      )}
      {members && (
        <Members project={project} onClose={() => setMembers(false)} />
      )}
    </>
  );
}
