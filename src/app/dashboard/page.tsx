"use client";

import { useState, useEffect, useRef } from "react";
import { authClient } from "@/lib/auth/client";
import dynamic from "next/dynamic";
import type { MapMarker, MapArea, MapConnector } from "@/components/InteractiveMap";
import type { ChartSeries, ChartDataPoint } from "@/components/InteractiveChart";

const InteractiveMap = dynamic(() => import("@/components/InteractiveMap"), { ssr: false });
const InteractiveChart = dynamic(() => import("@/components/InteractiveChart"), { ssr: false });

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  MessageSquarePlus,
  Send,
  LogOut,
  User,
  Loader2,
  Bot,
  ExternalLink,
  Globe,
  Sparkles,
  Menu,
  X,
  Trash2,
  Pencil,
  BookOpen,
  Bookmark,
  Plus,
  KeyRound
} from "lucide-react";

interface Thread {
  id: string;
  title: string;
  created_at: string;
}

const rawModelId = process.env.NEXT_PUBLIC_GEMINI_MODEL ?? "gemini-3.5-flash-lite";
const formatModelDisplayName = (modelId: string) => {
  if (!modelId) return "Gemini Assistant";
  return modelId
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
};
export default function DashboardPage() {
  const { data: session, isPending } = authClient.useSession();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(null);
  const [threadPromptMap, setThreadPromptMap] = useState<Record<string, { id: number; title: string; userInstruction?: string }>>({});
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dailyUsage, setDailyUsage] = useState<{ used: number; limit: number; remaining: number } | null>(null);

  const [messages, setMessages] = useState<Array<{ id: string; role: string; content: string; parts?: Array<{ type: string; text?: string; toolName?: string; output?: unknown; input?: unknown; toolInvocation?: { toolName?: string; result?: unknown; args?: unknown; output?: unknown; input?: unknown }; [key: string]: unknown }>; toolInvocations?: Array<{ toolCallId: string; toolName: string; state: string; result?: Record<string, unknown> }> }>>([]);
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedPrompt, setSelectedPrompt] = useState<{ id: number; title: string; userInstruction?: string } | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const [prompts, setPrompts] = useState<Array<{ id: number; title: string; prompt_text: string | null; user_instruction: string; created_at: string; updated_at: string; canManage: boolean; is_shared: boolean; manager_user_id: string; associatedTables?: Array<{ logical_name: string; physical_table: string; unique_keys: unknown; headers: unknown }> }>>([]);
  const [currentAgentModel, setCurrentAgentModel] = useState<string | null>(null);

  const effectiveModelId = (() => {
    if (currentAgentModel) return currentAgentModel;
    if (selectedPrompt && prompts.length > 0) {
      const found = prompts.find((p) => p.id === selectedPrompt.id);
      if (found && found.prompt_text) {
        const mMatch = found.prompt_text.match(/^\s*MODEL\s*:\s*(gemini-[a-z0-9.-]+)\s*$/im);
        if (mMatch) {
          return mMatch[1].toLowerCase();
        }
      }
    }
    return rawModelId;
  })();

  const modelDisplayName = formatModelDisplayName(effectiveModelId);
  const [isPromptLibraryOpen, setIsPromptLibraryOpen] = useState(false);

  const dynamicPlaceholder = selectedPrompt
    ? `Ask ${selectedPrompt.title} (or query/chart its stored data)...`
    : "Ask a question, generate a map, or plot a chart...";
  const [isSavedTablesOpen, setIsSavedTablesOpen] = useState(false);
  const [selectedPromptTablesTarget, setSelectedPromptTablesTarget] = useState<{ promptId: number; promptTitle: string } | null>(null);
  const [savedTables, setSavedTables] = useState<Array<{ prompt_id?: number; prompt_title: string; logical_name: string; physical_table: string; headers: string[]; unique_keys: string[]; columns: string[]; rows: Record<string, unknown>[]; canManage?: boolean }>>([]);
  const [loadingTables, setLoadingTables] = useState(false);

  const fetchSavedTables = async (promptId?: number) => {
    setLoadingTables(true);
    try {
      const url = promptId ? `/api/tables?promptId=${promptId}` : "/api/tables";
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setSavedTables(data.tables || []);
      }
    } catch (err) {
      console.error("Failed to fetch saved tables", err);
    } finally {
      setLoadingTables(false);
    }
  };

  const exportTableCSV = (tableName: string, columns: string[], rows: Record<string, unknown>[]) => {
    const csvContent = [
      columns.join(","),
      ...rows.map((r) => columns.map((c) => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(","))
    ].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `${tableName}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const [newPromptTitle, setNewPromptTitle] = useState("");
  const [newPromptText, setNewPromptText] = useState("");
  const [newUserInstruction, setNewUserInstruction] = useState("");

  const [editingPromptId, setEditingPromptId] = useState<number | null>(null);
  const [editPromptTitle, setEditPromptTitle] = useState("");
  const [editPromptText, setEditPromptText] = useState("");
  const [editUserInstruction, setEditUserInstruction] = useState("");

  const [availableUsers, setAvailableUsers] = useState<Array<{ id: string; email: string; name?: string }>>([]);
  const [transferTargetPrompt, setTransferTargetPrompt] = useState<{ id: number; title: string } | null>(null);
  const [selectedTransferUserId, setSelectedTransferUserId] = useState<string>("");
  const [isTransferring, setIsTransferring] = useState<boolean>(false);
  const [visibleAiInstructionIds, setVisibleAiInstructionIds] = useState<Record<number, boolean>>({});

  const [duplicateTargetPrompt, setDuplicateTargetPrompt] = useState<{ id: number; title: string; tableCount: number } | null>(null);
  const [copyTableData, setCopyTableData] = useState<boolean>(false);
  const [isDuplicating, setIsDuplicating] = useState<boolean>(false);

  const [tableFilters, setTableFilters] = useState<Record<string, { draftColumn: string; draftQuery: string; chips: Array<{ id: string; column: string; columnLabel: string; value: string }> }>>({});
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const handleClearPrompt = () => {
    setSelectedPrompt(null);
    if (currentThreadId) {
      setThreadPromptMap((prev) => {
        const copy = { ...prev };
        delete copy[currentThreadId];
        return copy;
      });
    }
  };
  const [tableSorts, setTableSorts] = useState<Record<string, { colIndex: number; direction: "asc" | "desc" } | null>>({});
  const [editingTableRowKey, setEditingTableRowKey] = useState<string | null>(null);
  const [editRowData, setEditRowData] = useState<Record<string, string>>({});
  const [addingRowTable, setAddingRowTable] = useState<string | null>(null);
  const [newRowValues, setNewRowValues] = useState<Record<string, string>>({});
  const [isSavingNewRow, setIsSavingNewRow] = useState<boolean>(false);
  const [isTableMaintenanceOn, setIsTableMaintenanceOn] = useState<boolean>(false);

  const handleSaveNewRow = async (tableName: string, promptId?: number) => {
    if (isSavingNewRow) return;
    setIsSavingNewRow(true);
    try {
      const res = await fetch('/api/tables', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ table: tableName, values: newRowValues }),
      });
      if (res.ok) {
        setAddingRowTable(null);
        setNewRowValues({});
        fetchSavedTables(promptId);
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Failed to insert row');
      }
    } catch (err) {
      console.error('Failed to insert row', err);
    } finally {
      setIsSavingNewRow(false);
    }
  };

  const handleSaveRow = async (tableName: string, rowId: unknown, promptId?: number) => {
    try {
      const res = await fetch('/api/tables', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ table: tableName, rowId, updates: editRowData }),
      });
      if (res.ok) {
        setEditingTableRowKey(null);
        setEditRowData({});
        fetchSavedTables(promptId);
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Failed to update row');
      }
    } catch (err) {
      console.error('Failed to update row', err);
    }
  };

  const handleDeleteRow = async (tableName: string, rowId: unknown, promptId?: number) => {
    if (!window.confirm('Delete this row? This action cannot be undone.')) return;
    try {
      const res = await fetch(`/api/tables?table=${tableName}&rowId=${rowId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        fetchSavedTables(promptId);
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Failed to delete row');
      }
    } catch (err) {
      console.error('Failed to delete row', err);
    }
  };

  const handleAddChip = (tableKey: string, t: { headers?: string[] }, safeCols: string[]) => {
    const filterState = tableFilters[tableKey] || { draftColumn: "ALL", draftQuery: "", chips: [] };
    const query = filterState.draftQuery.trim();
    if (!query) return;

    const col = filterState.draftColumn;
    const colIndex = safeCols.indexOf(col);
    const columnLabel = col === "ALL" ? "All Columns" : (t.headers && colIndex !== -1 ? t.headers[colIndex] : col);

    const newChip = {
      id: String(Date.now() + Math.random()),
      column: col,
      columnLabel,
      value: query,
    };

    setTableFilters((prev) => ({
      ...prev,
      [tableKey]: {
        ...filterState,
        draftQuery: "",
        chips: [...filterState.chips, newChip],
      },
    }));
  };

  const compareTableValues = (a: string, b: string, direction: "asc" | "desc"): number => {
    const cleanA = (a || "").replace(/\*\*/g, "").trim();
    const cleanB = (b || "").replace(/\*\*/g, "").trim();

    const numMatchA = cleanA.match(/^-?\d+(\.\d+)?/);
    const numMatchB = cleanB.match(/^-?\d+(\.\d+)?/);

    let res = 0;
    if (numMatchA && numMatchB) {
      const numA = parseFloat(numMatchA[0]);
      const numB = parseFloat(numMatchB[0]);
      if (!isNaN(numA) && !isNaN(numB)) {
        res = numA - numB;
      } else {
        res = cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
      }
    } else {
      res = cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
    }

    return direction === "asc" ? res : -res;
  };


  const fetchUsers = async () => {
    try {
      const res = await fetch("/api/users");
      if (res.ok) {
        const data = await res.json();
        setAvailableUsers(data.users || []);
      }
    } catch (err) {
      console.error("Failed to fetch users", err);
    }
  };

  const fetchPrompts = async () => {
    try {
      const res = await fetch("/api/prompts");
      if (res.ok) {
        const data = await res.json();
        setPrompts(data.prompts || []);
      }
    } catch (err) {
      console.error("Failed to fetch prompts", err);
    }
  };


  const handleCreatePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPromptTitle.trim() || !newPromptText.trim()) return;
    try {
      const res = await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newPromptTitle.trim(),
          prompt_text: newPromptText.trim(),
          user_instruction: newUserInstruction.trim(),
        }),
      });
      if (res.ok) {
        const created = await res.json();
        setPrompts((prev) => [created, ...prev]);
        setNewPromptTitle("");
        setNewPromptText("");
        setNewUserInstruction("");
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to create prompt");
      }
    } catch (err) {
      console.error("Failed to create prompt", err);
    }
  };


  const handleUpdatePrompt = async (e: React.FormEvent, id: number) => {
    e.preventDefault();
    if (!editPromptTitle.trim() || !editPromptText.trim()) return;
    try {
      const res = await fetch(`/api/prompts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editPromptTitle.trim(),
          prompt_text: editPromptText.trim(),
          user_instruction: editUserInstruction.trim(),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to update prompt");
        return;
      }
      const data = await res.json();
      const updated = data.prompt || data;
      setPrompts((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setEditingPromptId(null);
    } catch (err) {
      console.error("Failed to update prompt", err);
    }
  };

  const handleCopyPrompt = async (id: number, withTableData = false) => {
    setIsDuplicating(true);
    try {
      const res = await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ duplicateFromId: id, copyTableData: withTableData }),
      });
      if (res.ok) {
        const duplicated = await res.json();
        setPrompts((prev) => [duplicated, ...prev]);
        fetchPrompts();
        fetchSavedTables();
        setDuplicateTargetPrompt(null);
        setCopyTableData(false);
        alert("Prompt copied to your library!");
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to copy prompt");
      }
    } catch (err) {
      console.error("Failed to copy prompt", err);
    } finally {
      setIsDuplicating(false);
    }
  };

  const handleToggleShare = async (id: number, currentShared: boolean) => {
    try {
      const res = await fetch(`/api/prompts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_shared: !currentShared }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to toggle share status");
        return;
      }
      const data = await res.json();
      const updated = data.prompt || data;
      setPrompts((prev) => prev.map((p) => (p.id === id ? updated : p)));
    } catch (err) {
      console.error("Failed to toggle share", err);
    }
  };

  const handleTransferManagement = async () => {
    if (!transferTargetPrompt || !selectedTransferUserId.trim() || isTransferring) return;
    setIsTransferring(true);
    try {
      const res = await fetch(`/api/prompts/${transferTargetPrompt.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transferToUserId: selectedTransferUserId.trim() }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to transfer management");
        return;
      }
      const data = await res.json();
      const updated = data.prompt || data;
      setPrompts((prev) => prev.map((p) => (p.id === transferTargetPrompt.id ? updated : p)));
      setTransferTargetPrompt(null);
      setSelectedTransferUserId("");
      await fetchPrompts();
      alert("Prompt management transferred successfully!");
    } catch (err) {
      console.error("Failed to transfer management", err);
    } finally {
      setIsTransferring(false);
    }
  };

  const handleDeletePrompt = async (promptObj: { id: number; title: string }) => {
    if (!window.confirm(`Delete prompt "${promptObj.title}"?\n\nWARNING: This will also permanently DROP all associated database tables and delete all saved rows belonging to this prompt. This action cannot be undone.`)) return;
    try {
      const res = await fetch(`/api/prompts/${promptObj.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setPrompts((prev) => prev.filter((p) => p.id !== promptObj.id));
        fetchPrompts();
        fetchSavedTables();
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to delete prompt");
      }
    } catch (err) {
      console.error("Failed to delete prompt", err);
    }
  };

  const handleSaveMessageAsPrompt = async (content: string) => {
    const title = window.prompt("Save prompt with title:", content.slice(0, 30));
    if (!title || !title.trim()) return;
    try {
      const res = await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), prompt_text: content }),
      });
      if (res.ok) {
        const created = await res.json();
        setPrompts((prev) => [created, ...prev]);
        alert("Prompt saved to library!");
      }
    } catch (err) {
      console.error("Failed to save prompt", err);
    }
  };

  const markdownComponents = {
    pre: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    code({ className, children, ...props }: { className?: string; children?: React.ReactNode; [key: string]: unknown }) {
      const codeString = String(children ?? "").trim();
      const isBlock = Boolean(className) || String(children).includes("\n");

      if (!isBlock) {
        return (
          <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-indigo-200" {...props}>
            {children}
          </code>
        );
      }

      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(codeString);
      } catch {
        // not valid JSON
      }

      if (parsed && typeof parsed === "object") {
        if (Array.isArray(parsed.series) && Array.isArray(parsed.data)) {
          return (
            <div className="my-3">
              <InteractiveChart
                title={String(parsed.title ?? "Chart")}
                subtitle={typeof parsed.subtitle === "string" ? parsed.subtitle : undefined}
                chartType={parsed.chartType as "bar" | "line" | "area" | "pie" | "radar" | undefined}
                xAxisLabel={typeof parsed.xAxisLabel === "string" ? parsed.xAxisLabel : undefined}
                yAxisLabel={typeof parsed.yAxisLabel === "string" ? parsed.yAxisLabel : undefined}
                series={(parsed.series as ChartSeries[]) ?? []}
                data={(parsed.data as ChartDataPoint[]) ?? []}
              />
            </div>
          );
        }

        const isMapPayload =
          (Array.isArray(parsed.markers) || Array.isArray(parsed.areas) || Array.isArray(parsed.connectors)) &&
          !(Array.isArray(parsed.series) && Array.isArray(parsed.data));

        if (isMapPayload) {
          return (
            <div className="my-3">
              <InteractiveMap
                title={String(parsed.title ?? "Map")}
                center={parsed.center as [number, number] | undefined}
                zoom={typeof parsed.zoom === "number" ? parsed.zoom : undefined}
                markers={(parsed.markers as MapMarker[]) ?? []}
                areas={(parsed.areas as MapArea[]) ?? []}
                connectors={(parsed.connectors as MapConnector[]) ?? []}
              />
            </div>
          );
        }
      }

      return (
        <div className="my-3 rounded-xl bg-slate-950 p-3.5 font-mono text-xs text-slate-200 overflow-x-auto border border-slate-800">
          <pre className="!bg-transparent !p-0 !m-0 !border-0 !text-inherit">
            <code className={className} {...props}>
              {children}
            </code>
          </pre>
        </div>
      );
    },
    table({ children }: { children?: React.ReactNode }) {
      return (
        <div className="my-3 overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full border-collapse text-left text-sm">{children}</table>
        </div>
      );
    },
    thead({ children }: { children?: React.ReactNode }) {
      return <thead className="bg-slate-900/80 text-xs uppercase tracking-wider text-slate-300 border-b border-slate-800">{children}</thead>;
    },
    tbody({ children }: { children?: React.ReactNode }) {
      return <tbody className="divide-y divide-slate-800/60 bg-slate-950/40">{children}</tbody>;
    },
    tr({ children }: { children?: React.ReactNode }) {
      return <tr className="hover:bg-slate-800/30 transition-colors">{children}</tr>;
    },
    th({ children }: { children?: React.ReactNode }) {
      return <th className="px-4 py-3 font-semibold text-slate-200">{children}</th>;
    },
    td({ children }: { children?: React.ReactNode }) {
      return <td className="px-4 py-3 text-slate-300">{children}</td>;
    },
    a({ href, children }: { href?: string; children?: React.ReactNode }) {
      return (
        <a href={href} target="_blank" rel="noreferrer" className="text-indigo-400 hover:text-indigo-300 underline font-medium">
          {children}
        </a>
      );
    },
    ul({ children }: { children?: React.ReactNode }) {
      return <ul className="list-disc pl-5 my-2 space-y-1">{children}</ul>;
    },
    ol({ children }: { children?: React.ReactNode }) {
      return <ol className="list-decimal pl-5 my-2 space-y-1">{children}</ol>;
    },
    li({ children }: { children?: React.ReactNode }) {
      return <li className="text-slate-200">{children}</li>;
    }
  };

  const fetchUsage = async () => {
    try {
      const res = await fetch("/api/usage");
      if (res.ok) {
        const data = await res.json();
        setDailyUsage(data);
      }
    } catch (err) {
      console.error("Failed to fetch usage", err);
    }
  };

  useEffect(() => {
    if (!isPending && !session?.user) {
      window.location.replace("/login");
    }
  }, [session, isPending]);

  const createNewThread = () => {
    setCurrentThreadId(null);
    setMessages([]);
    setSelectedPrompt(null);
    setInput("");
    inputRef.current?.focus();
  };

  const fetchThreads = async () => {
    try {
      const res = await fetch("/api/threads");
      if (res.ok) {
        const data = await res.json();
        setThreads(data.threads || []);
        if (data.dailyUsage) {
          setDailyUsage(data.dailyUsage);
        }
      }
    } catch (err) {
      console.error("Failed to fetch threads", err);
    }
  };

  const loadMessagesForThread = async (threadId: string) => {
    try {
      const res = await fetch(`/api/threads/${threadId}`);
      if (res.ok) {
        const data = await res.json();
        setMessages(data.messages || []);
        let foundP: { id: number; title: string; userInstruction?: string } | null = null;
        if (data.prompt_id) {
          const foundPrompt = prompts.find((p) => p.id === Number(data.prompt_id));
          if (foundPrompt) {
            foundP = { id: foundPrompt.id, title: foundPrompt.title, userInstruction: foundPrompt.user_instruction };
          } else {
            const msgWithPrompt = (data.messages || []).find((m: { prompt_id?: number; prompt_title?: string; joined_prompt_title?: string }) => m.prompt_id && (m.prompt_title || m.joined_prompt_title));
            if (msgWithPrompt) {
              foundP = { id: Number(msgWithPrompt.prompt_id), title: String(msgWithPrompt.prompt_title || msgWithPrompt.joined_prompt_title), userInstruction: "" };
            }
          }
        } else {
          const msgWithPrompt = (data.messages || []).find((m: { prompt_id?: number; prompt_title?: string; joined_prompt_title?: string }) => m.prompt_id && (m.prompt_title || m.joined_prompt_title));
          if (msgWithPrompt) {
            foundP = { id: Number(msgWithPrompt.prompt_id), title: String(msgWithPrompt.prompt_title || msgWithPrompt.joined_prompt_title), userInstruction: "" };
          } else {
            const threadObj = threads.find((t) => t.id === threadId) as { prompt_id?: number; prompt_title?: string } | undefined;
            if (threadObj?.prompt_id && threadObj?.prompt_title) {
              foundP = { id: Number(threadObj.prompt_id), title: String(threadObj.prompt_title), userInstruction: "" };
            }
          }
        }

        if (foundP) {
          setSelectedPrompt(foundP);
          setThreadPromptMap((prev) => ({ ...prev, [threadId]: foundP }));
        } else if (threadPromptMap[threadId]) {
          setSelectedPrompt(threadPromptMap[threadId]);
        } else {
          setSelectedPrompt(null);
        }
      }
    } catch (err) {
      console.error("Failed to load messages", err);
      setMessages([]);
    }
  };

  useEffect(() => {
    if (session?.user) {
      let active = true;
      fetch("/api/threads")
        .then((res) => (res.ok ? res.json() : { threads: [] }))
        .then((data) => {
          if (!active) return;
          const ths = data.threads || [];
          setThreads(ths);
          if (data.dailyUsage) {
            setDailyUsage(data.dailyUsage);
          }
          if (ths.length > 0 && !currentThreadId) {
            const firstId = ths[0].id;
            setCurrentThreadId(firstId);
            fetch(`/api/threads/${firstId}`)
              .then((r) => (r.ok ? r.json() : { messages: [] }))
              .then((msgData) => {
                if (active) setMessages(msgData.messages || []);
              })
              .catch((e) => console.error("Failed to load messages", e));
          } else if (ths.length === 0) {
            setCurrentThreadId(null);
            setMessages([]);
            inputRef.current?.focus();
          }
        })
        .catch((err) => console.error("Failed to load threads", err))
        .finally(() => {
          if (active) setLoadingThreads(false);
        });

      return () => {
        active = false;
      };
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    if (currentThreadId === null) {
      inputRef.current?.focus();
    }
  }, [currentThreadId]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInput(e.target.value);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const userInput = input.trim();
    if ((!userInput && !selectedPrompt) || isLoading) return;

    let activeThreadId = currentThreadId;
    if (!activeThreadId) {
      try {
        const titleSource = userInput || selectedPrompt?.title || "New Conversation";
        const threadRes = await fetch("/api/threads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: titleSource.slice(0, 30),
            ...(selectedPrompt ? { promptId: selectedPrompt.id } : {}),
          }),
        });
        if (threadRes.ok) {
          const newThread = await threadRes.json();
          activeThreadId = newThread.id;
          setCurrentThreadId(newThread.id);
          setThreads((prev) => [newThread, ...prev]);
          if (selectedPrompt) {
            setThreadPromptMap((prev) => ({ ...prev, [newThread.id]: selectedPrompt }));
          }
          fetchUsage();
        }
      } catch (err) {
        console.error("Failed to create thread on first message", err);
      }
    }
    if (!activeThreadId) return;

    const userContent = selectedPrompt
      ? (userInput ? `[Using: ${selectedPrompt.title}]\n${userInput}` : `[Using: ${selectedPrompt.title}]`)
      : userInput;

    if (activeThreadId && selectedPrompt) {
      setThreadPromptMap((prev) => ({ ...prev, [activeThreadId]: selectedPrompt }));
    }

    setInput("");

    const userMsg = {
      id: crypto.randomUUID(),
      role: "user",
      content: userContent,
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

      const currentActivePromptId = selectedPrompt?.id ?? threadPromptMap[activeThreadId]?.id ?? null;

    let scoredTimeout = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => { scoredTimeout = true; controller.abort("Request timed out after 8 minutes"); }, 480_000);
    let clearedTimeout = false;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...messages, userMsg].map((m) => ({ role: m.role, content: m.content })),
          threadId: activeThreadId,
          promptId: currentActivePromptId,
          activePromptId: currentActivePromptId,
        }),
        signal: controller.signal,
      });
      const agentModelHeader = res.headers.get('X-Agent-Model');
      if (agentModelHeader) {
        setCurrentAgentModel(agentModelHeader);
      }


      if (!res.ok) {
        if (!clearedTimeout) {
          clearTimeout(timeoutId);
          clearedTimeout = true;
        }
        const errData = await res.json().catch(() => ({}));
        throw new Error((errData as { error?: string }).error || `Request failed with status ${res.status}`);
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      const assistantMsg: {
        id: string;
        role: string;
        content: string;
        mapData?: unknown;
        chartData?: unknown;
        parts?: Array<{ type: string; text?: string; toolName?: string; output?: unknown; input?: unknown; [key: string]: unknown }>;
        toolInvocations?: Array<{ toolCallId: string; toolName: string; state: string; result?: Record<string, unknown> }>;
      } = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "",
        parts: [],
        toolInvocations: [],
      };
      setMessages((prev) => [...prev, assistantMsg]);

      let buffer = "";
      const toolNamesById = new Map<string, string>();
      let hasReceivedTextDelta = false;
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(":")) continue;
            if (trimmed === "data: [DONE]") continue;

            if (trimmed.startsWith("data: ")) {
              const jsonStr = trimmed.slice(6);
              try {
                const event = JSON.parse(jsonStr);
                  if (event.type === "error" && typeof event.errorText === "string") {
                    hasReceivedTextDelta = true;
                    const errorText = event.errorText;
                    assistantMsg.content += errorText;
                    const textPart = assistantMsg.parts?.find((p) => p.type === "text" || p.type === "reasoning");
                    if (textPart) {
                      textPart.type = "text";
                      textPart.text = errorText;
                    } else {
                      assistantMsg.parts = [...(assistantMsg.parts || []), { type: "text", text: errorText }];
                    }
                  } else if (event.type === "reasoning-start" || event.type === "reasoning-delta") {
                    const reasoningChunk = typeof event.delta === "string" ? event.delta : typeof event.textDelta === "string" ? event.textDelta : typeof event.text === "string" ? event.text : "";
                    if (!hasReceivedTextDelta && !assistantMsg.content) {
                      const reasoningText = event.type === "reasoning-start" ? "Gemini is reasoning..." : (reasoningChunk || "Gemini is reasoning...");
                      const reasoningPart = assistantMsg.parts?.find((p) => p.type === "reasoning");
                      if (reasoningPart) {
                        reasoningPart.text = (reasoningPart.text || "") + reasoningChunk;
                      } else {
                        assistantMsg.parts = [...(assistantMsg.parts || []), { type: "reasoning", text: reasoningText }];
                      }
                    }
                  } else if (event.type === "text-delta") {
                    const chunkText = typeof event.delta === "string" ? event.delta : typeof event.textDelta === "string" ? event.textDelta : typeof event.text === "string" ? event.text : "";
                    if (chunkText) {
                      if (!hasReceivedTextDelta) {
                        hasReceivedTextDelta = true;
                        // Remove any reasoning indicator
                        assistantMsg.parts = (assistantMsg.parts || []).filter((p) => p.type !== "reasoning");
                        if (assistantMsg.content.includes("Gemini is reasoning...")) {
                          assistantMsg.content = assistantMsg.content.replace("Gemini is reasoning...", "");
                        }
                      }
                      assistantMsg.content += chunkText;
                      const textPart = assistantMsg.parts?.find((p) => p.type === "text");
                      if (textPart) {
                        textPart.text = (textPart.text || "") + chunkText;
                      } else {
                        assistantMsg.parts = [...(assistantMsg.parts || []), { type: "text", text: chunkText }];
                      }
                    }
                  } else if (event.type === "tool-input-available" && event.toolCallId) {
                    if (event.toolName) {
                      toolNamesById.set(event.toolCallId, event.toolName);
                    }
                    const chunkText = typeof event.delta === "string" ? event.delta : typeof event.textDelta === "string" ? event.textDelta : typeof event.text === "string" ? event.text : "";
                    if (chunkText) {
                      assistantMsg.content += chunkText;
                      const textPart = assistantMsg.parts?.find((p) => p.type === "text");
                      if (textPart) {
                        textPart.text = (textPart.text || "") + chunkText;
                      } else {
                        assistantMsg.parts = [...(assistantMsg.parts || []), { type: "text", text: chunkText }];
                      }
                    }
                    if (event.toolName === "render_chart" && event.input && typeof event.input === "object" && event.input !== null) {
                      assistantMsg.chartData = event.input;
                    }
                    if (event.toolName === "render_map" && event.input && typeof event.input === "object" && event.input !== null) {
                      assistantMsg.mapData = event.input;
                    }
                    assistantMsg.parts = [...(assistantMsg.parts || []), event];
                  } else if (event.type === "tool-output-available" && event.toolCallId) {
                    const resolvedToolName = event.toolName ?? toolNamesById.get(event.toolCallId);
                    if (resolvedToolName) {
                      event.toolName = resolvedToolName;
                    }
                    const outputObj = event.output && typeof event.output === "object" ? (event.output as Record<string, unknown>) : null;
                    const isChartOutput = resolvedToolName === "render_chart" || (outputObj && Array.isArray(outputObj.series) && Array.isArray(outputObj.data));
                    const isMapOutput = resolvedToolName === "render_map" || (outputObj && (outputObj.title || Array.isArray(outputObj.markers) || Array.isArray(outputObj.areas) || Array.isArray(outputObj.connectors)));

                    if (isChartOutput && event.output) {
                      assistantMsg.chartData = event.output;
                    }
                    if (isMapOutput && event.output) {
                      assistantMsg.mapData = event.output;
                    }
                    assistantMsg.parts = [...(assistantMsg.parts || []), event];
                  } else if (
                    event.type === "tool-output-available" ||
                    event.type === "tool-input-available" ||
                    event.type === "tool-call" ||
                    event.type === "tool-result" ||
                    event.toolName === "render_map" ||
                    event.toolName === "render_chart" ||
                    (event.type && (event.type.includes("render_map") || event.type.includes("render_chart")))
                  ) {
                    const payload = event.output ?? event.input ?? event.result ?? event.args;
                    if (payload && typeof payload === "object" && payload !== null && event.toolName === "render_map") {
                      assistantMsg.mapData = payload;
                    }
                    assistantMsg.parts = [...(assistantMsg.parts || []), event];
                  } else if (event.type) {
                    assistantMsg.parts = [...(assistantMsg.parts || []), event];
                  }
                } catch {
                  // If not valid JSON, treat as raw text delta if needed
                  if (!jsonStr.includes("[DONE]")) {
                    assistantMsg.content += jsonStr;
                    const textPart = assistantMsg.parts?.find((p) => p.type === "text");
                    if (textPart) {
                      textPart.text = (textPart.text || "") + jsonStr;
                    } else {
                      assistantMsg.parts = [...(assistantMsg.parts || []), { type: "text", text: jsonStr }];
                    }
                  }
                }
            }
          }
          setMessages((prev) => [...prev.slice(0, -1), { ...assistantMsg }]);
        }
      }
      if (!assistantMsg.content && (!assistantMsg.parts || assistantMsg.parts.length === 0)) {
        const emptyMsg = "Model returned an empty response—please try again.";
        assistantMsg.content = emptyMsg;
        assistantMsg.parts = [{ type: "text", text: emptyMsg }];
        setMessages((prev) => [...prev.slice(0, -1), { ...assistantMsg }]);
      }
      if (!clearedTimeout) {
        clearTimeout(timeoutId);
        clearedTimeout = true;
      }
    } catch (err: unknown) {
      if (!clearedTimeout) {
        clearTimeout(timeoutId);
        clearedTimeout = true;
      }
      const errMessage = err instanceof Error ? err.message : String(err);
      const isAbort = (err as Error)?.name === "AbortError" || scoredTimeout;
      const displayMsg = isAbort
        ? "Request timed out after 8 minutes (Gemini is experiencing high demand or rate limits). Please wait 30 seconds and try again."
        : errMessage;

      if (!isAbort) {
        console.error("Chat error:", err);
      }
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === "assistant" && !last.content && (!last.parts || last.parts.length === 0)) {
          return [...prev.slice(0, -1), { ...last, content: displayMsg, parts: [{ type: "text", text: displayMsg }] }];
        }
        return [
          ...prev,
          { id: crypto.randomUUID(), role: "assistant", content: displayMsg, parts: [{ type: "text", text: displayMsg }] },
        ];
      });
    } finally {
      setIsLoading(false);
      fetchUsage();
      fetchThreads();
    }
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);


  const handleSignOut = async () => {
    await authClient.signOut();
    window.location.replace("/login");
  };

  if (isPending || loadingThreads) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
      </div>
    );
  }


  if (!session?.user) {
    return null;
  }

  return (
    <div className="flex h-screen bg-slate-950 overflow-hidden text-slate-100">
      {sidebarOpen && (
        <div 
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside className={`
        fixed inset-y-0 left-0 z-50 w-72 bg-slate-900 border-r border-slate-800 flex flex-col transition-transform duration-300 md:relative md:translate-x-0
        ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}
      `}>
        <div className="flex items-center justify-between p-4 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white font-bold">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="font-semibold text-lg tracking-tight">Neon AI Chat</span>
          </div>
          <button 
            onClick={() => setSidebarOpen(false)}
            className="md:hidden text-slate-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-3">
          <button
            onClick={() => {
              createNewThread();
              setSidebarOpen(false);
            }}
            className="w-full flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 px-4 text-sm font-medium text-white shadow-lg shadow-indigo-600/20 transition-all"
          >
            <MessageSquarePlus className="h-4 w-4" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
          <div className="px-3 py-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
            Conversations
          </div>

          {threads.length === 0 ? (
            <div className="px-3 py-4 text-sm text-slate-500 text-center">No conversations yet</div>
          ) : (
            threads.map((t) => (
              <div
                key={t.id}
                onClick={() => {
                  setCurrentThreadId(t.id);
                  loadMessagesForThread(t.id);
                  setSidebarOpen(false);
                }}
                className={`group w-full flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all text-left cursor-pointer ${
                  currentThreadId === t.id
                    ? "bg-slate-800 text-white border border-slate-700/50"
                    : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
                }`}
              >
                <div className="flex items-center gap-3 truncate min-w-0">
                  <Globe className="h-4 w-4 shrink-0 text-indigo-400" />
                  <span className="truncate">{t.title}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const newTitle = window.prompt("Rename conversation:", t.title);
                      if (newTitle && newTitle.trim()) {
                        fetch(`/api/threads/${t.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ title: newTitle.trim() }),
                        })
                          .then((res) => {
                            if (res.ok) {
                              setThreads((prev) =>
                                prev.map((item) => (item.id === t.id ? { ...item, title: newTitle.trim() } : item))
                              );
                            }
                          })
                          .catch((err) => console.error("Failed to rename thread", err));
                      }
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-indigo-400 transition-all rounded"
                    title="Rename conversation"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm("Delete this conversation permanently?")) {
                        fetch(`/api/threads/${t.id}`, {
                          method: "DELETE",
                        })
                          .then((res) => {
                            if (res.ok) {
                              setThreads((prev) => prev.filter((item) => item.id !== t.id));
                              if (currentThreadId === t.id) {
                                setCurrentThreadId(null);
                                setMessages([]);
                              }
                            }
                          })
                          .catch((err) => console.error("Failed to delete thread", err));
                      }
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-400 transition-all rounded"
                    title="Delete conversation"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>


        <div className="p-4 border-t border-slate-800 bg-slate-900/50">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-3 truncate">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 border border-slate-700 text-indigo-400">
                <User className="h-4 w-4" />
              </div>
              <div className="truncate">
                <p className="text-sm font-medium text-white truncate">{session.user.name || "User"}</p>
                <p className="text-xs text-slate-400 truncate">{session.user.email}</p>
              </div>
            </div>
          </div>
          <button
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-slate-800 hover:bg-rose-500/10 hover:border-rose-500/30 hover:text-rose-400 py-2 px-3 text-sm font-medium text-slate-300 border border-slate-700/60 transition-all"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      <main className="flex-1 flex flex-col min-w-0 bg-slate-950">
        <header className="h-16 border-b border-slate-800 bg-slate-900/40 backdrop-blur flex items-center justify-between px-4 md:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="md:hidden text-slate-400 hover:text-white"
            >
              <Menu className="h-6 w-6" />
            </button>
            <h1 className="text-base font-semibold text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-400" />
              <span>{modelDisplayName}</span>
            </h1>
            <div className="hidden md:flex items-center ml-2">
                {selectedPrompt ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600/20 border border-indigo-500/30 px-3 py-1 text-xs font-medium text-indigo-300 shadow-sm" title={`Prompt: ${selectedPrompt.title}`}>
                    <BookOpen className="h-3 w-3 text-indigo-400 shrink-0" />
                    <span>Prompt: {selectedPrompt.title}</span>
                    <button
                      type="button"
                      onClick={handleClearPrompt}
                      className="ml-1 text-slate-400 hover:text-white rounded-full p-0.5 hover:bg-slate-800 transition-colors"
                      title="Clear prompt"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 border border-slate-800 px-3 py-1 text-xs text-slate-400">
                    <span>No stored prompt active</span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPromptLibraryOpen(true);
                        fetchPrompts();
                        fetchUsers();
                      }}
                      className="text-indigo-400 hover:text-indigo-300 underline font-medium ml-1"
                    >
                      Select Prompt
                    </button>
                  </span>
                )}
              </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden sm:block text-xs text-slate-400 bg-slate-900 px-3 py-1.5 rounded-full border border-slate-800" title="Resets daily at 00:00 UTC">
              {dailyUsage ? (
                <span>
                  <span className="text-indigo-400 font-medium">{dailyUsage.remaining ?? Math.max(0, 100 - (dailyUsage.used || 0))} / 100 requests available</span>
                </span>
              ) : (
                <span>Available: <span className="text-indigo-400 font-medium">100 / 100 requests</span></span>
              )}
            </div>
            <div className="flex items-center gap-2 border-l border-slate-800 pl-3">
              <span className="text-xs text-slate-300 hidden lg:inline truncate max-w-[160px]" title={session.user.email}>
                {session.user.email}
              </span>
              <button
                type="button"
                onClick={() => {
                  setCurrentPassword("");
                  setNewPassword("");
                  setConfirmNewPassword("");
                  setPasswordFeedback(null);
                  setIsChangePasswordOpen(true);
                }}
                className="flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 transition-all shadow-sm"
                title="Change Password"
              >
                <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                <span className="hidden sm:inline">Change Password</span>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/10 hover:border-rose-500/30 hover:text-rose-400 px-3 py-1.5 text-xs font-medium text-slate-300 border border-slate-700 transition-all shadow-sm"
                title="Sign Out"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            </div>
          </div>
        </header>


        <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-4">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-600/10 border border-indigo-500/20 text-indigo-400">
                <Sparkles className="h-8 w-8" />
              </div>
              <h3 className="text-xl font-bold text-white">How can I help you today?</h3>
              <p className="text-sm text-slate-400">
                Ask questions or paste public URLs for me to fetch and summarize with citations!
              </p>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex items-start gap-4 ${
                  m.role === "user" ? "flex-row-reverse" : "flex-row"
                }`}
              >
                  {(m as { prompt_title?: string; joined_prompt_title?: string }).prompt_title || (m as { prompt_title?: string; joined_prompt_title?: string }).joined_prompt_title ? (
                    <div className="mb-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-900/60 border border-indigo-500/30 px-2.5 py-0.5 text-xs font-medium text-indigo-300 shadow-sm" title={`Prompt: ${(m as { prompt_title?: string; joined_prompt_title?: string }).prompt_title || (m as { prompt_title?: string; joined_prompt_title?: string }).joined_prompt_title}`}>
                        <BookOpen className="h-3 w-3 shrink-0" />
                        <span>Prompt: {(m as { prompt_title?: string; joined_prompt_title?: string }).prompt_title || (m as { prompt_title?: string; joined_prompt_title?: string }).joined_prompt_title}</span>
                      </span>
                    </div>
                  ) : null}
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-bold ${
                    m.role === "user"
                      ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/20"
                      : "bg-slate-800 border border-slate-700 text-indigo-400"
                  }`}
                >
                  {m.role === "user" ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                </div>


                <div
                  className={`max-w-[80%] md:max-w-[70%] rounded-2xl px-5 py-3.5 text-sm leading-relaxed shadow-sm ${
                    m.role === "user"
                      ? "bg-indigo-600 text-white rounded-tr-none"
                      : "bg-slate-900 border border-slate-800 text-slate-100 rounded-tl-none"
                  }`}
                >
                  {m.role === "user" ? (
                    <div className="whitespace-pre-wrap">
                      {(() => {
                        const match = m.content.match(/^(\[Using: [^\]]+\])\n?([\s\S]*)$/);
                        if (match) {
                          const [, usingPart, rest] = match;
                          const promptTitleOnly = usingPart.replace(/^\[Using:\s*|\s*\]$/g, "");
                          return (
                            <div className="flex flex-col gap-1.5">
                              <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-indigo-700/50 border border-indigo-400/30 px-2.5 py-0.5 text-xs font-medium text-indigo-200" title={promptTitleOnly}>
                                <BookOpen className="h-3 w-3 shrink-0" />
                                <span>{promptTitleOnly}</span>
                              </span>
                              {rest && <span>{rest}</span>}
                            </div>
                          );
                        }
                        return m.content;
                      })()}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {m.parts && Array.isArray(m.parts) && m.parts.length > 0 ? (
                        (() => {
                          let mapRendered = false;
                          let chartRendered = false;
                          return m.parts.map((part, pIdx) => {
                            if (part.type === "text") {
                              return (
                                <div key={pIdx} className="prose prose-invert max-w-none text-sm">
                                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents as any}>
                                    {part.text || ""}
                                  </ReactMarkdown>
                                </div>
                              );
                            }

                            const isMapTool =
                              part.type === "tool-render_map" ||
                              (part as Record<string, unknown>).toolName === "render_map" ||
                              ((part as Record<string, unknown>).toolInvocation as Record<string, unknown>)?.toolName === "render_map" ||
                              (() => {
                                const pRecord = part as Record<string, unknown>;
                                const toolInv = pRecord.toolInvocation as Record<string, unknown> | undefined;
                                const payload = pRecord.output ?? pRecord.input ?? pRecord.result ?? pRecord.args ?? toolInv?.result ?? toolInv?.args;
                                const payloadRecord = payload as Record<string, unknown> | null;
                                return payloadRecord && typeof payloadRecord === "object" && !(Array.isArray(payloadRecord.series) && Array.isArray(payloadRecord.data)) && (payloadRecord.title || Array.isArray(payloadRecord.markers) || Array.isArray(payloadRecord.areas) || Array.isArray(payloadRecord.connectors));
                              })() ||
                              (part.type && part.type.includes("render_map"));

                            if (isMapTool) {
                              if (mapRendered) return null;
                              // eslint-disable-next-line @typescript-eslint/no-explicit-any
                              const mapPayload = (part as any).output ?? (part as any).input ?? (part as any).result ?? (part as any).args ?? (part as any).toolInvocation?.result ?? (part as any).toolInvocation?.args;
                              
                              if (mapPayload && typeof mapPayload === "object" && mapPayload !== null) {
                                const mp = mapPayload as Record<string, unknown>;
                                if (!(Array.isArray(mp.series) && Array.isArray(mp.data))) {
                                  mapRendered = true;
                                  const md = mapPayload as Record<string, unknown>;
                                  return (
                                    <div key={pIdx} className="my-2">
                                      <InteractiveMap
                                        title={String(md.title ?? "Map")}
                                        center={md.center as [number, number] | undefined}
                                        zoom={typeof md.zoom === "number" ? md.zoom : undefined}
                                        markers={(md.markers as MapMarker[]) ?? []}
                                        areas={(md.areas as MapArea[]) ?? []}
                                        connectors={(md.connectors as MapConnector[]) ?? []}
                                      />
                                    </div>
                                  );
                                }
                              }

                              if (part.state === "input-streaming" || part.state === "call") {
                                return (
                                  <div key={pIdx} className="my-2 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-indigo-300 flex items-center gap-2">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                                    <span>Generating interactive map...</span>
                                  </div>
                                );
                              }

                              return null;
                            }
                            const isChartTool =
                              part.type === "tool-render_chart" ||
                              (part as Record<string, unknown>).toolName === "render_chart" ||
                              ((part as Record<string, unknown>).toolInvocation as Record<string, unknown>)?.toolName === "render_chart" ||
                              (() => {
                                const pRecord = part as Record<string, unknown>;
                                const toolInv = pRecord.toolInvocation as Record<string, unknown> | undefined;
                                const payload = pRecord.output ?? pRecord.input ?? pRecord.result ?? pRecord.args ?? toolInv?.result ?? toolInv?.args;
                                const payloadRecord = payload as Record<string, unknown> | null;
                                return payloadRecord && typeof payloadRecord === "object" && Array.isArray(payloadRecord.series) && Array.isArray(payloadRecord.data);
                              })() ||
                              (part.type && part.type.includes("render_chart") && !part.type.includes("render_map"));

                            if (isChartTool) {
                              if (chartRendered) return null;
                              // eslint-disable-next-line @typescript-eslint/no-explicit-any
                              const chartPayload = (part as any).output ?? (part as any).input ?? (part as any).result ?? (part as any).args ?? (part as any).toolInvocation?.result ?? (part as any).toolInvocation?.args;

                              if (chartPayload && typeof chartPayload === "object" && chartPayload !== null) {
                                const cd = chartPayload as Record<string, unknown>;
                                if (Array.isArray(cd.series) && Array.isArray(cd.data)) {
                                  chartRendered = true;
                                  return (
                                    <div key={pIdx} className="my-2">
                                      <InteractiveChart
                                        title={String(cd.title ?? "Chart")}
                                        subtitle={typeof cd.subtitle === "string" ? cd.subtitle : undefined}
                                        chartType={cd.chartType as "bar" | "line" | "area" | "pie" | "radar" | undefined}
                                        xAxisLabel={typeof cd.xAxisLabel === "string" ? cd.xAxisLabel : undefined}
                                        yAxisLabel={typeof cd.yAxisLabel === "string" ? cd.yAxisLabel : undefined}
                                        series={(cd.series as ChartSeries[]) ?? []}
                                        data={(cd.data as ChartDataPoint[]) ?? []}
                                      />
                                    </div>
                                  );
                                }
                              }

                              if (part.state === "input-streaming" || part.state === "call") {
                                return (
                                  <div key={pIdx} className="my-2 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-indigo-300 flex items-center gap-2">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                                    <span>Generating interactive chart...</span>
                                  </div>
                                );
                              }

                              return null;
                            }


                            return null;
                          });
                        })()
                      ) : (
                        <div className="prose prose-invert max-w-none text-sm">
                          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents as any}>
                            {m.content}
                          </ReactMarkdown>
                        </div>
                      )}
                    </div>
                  )}
                  {m.toolInvocations && m.toolInvocations.map((toolInvocation: { toolCallId: string; toolName: string; state: string; result?: Record<string, unknown> }) => {
                    const { toolCallId, toolName, state, result } = toolInvocation;
                    if (state === "result") {
                      if (toolName === "fetchUrl" && result && typeof result.url === "string") {
                        return (
                          <div key={toolCallId} className="mt-3 pt-3 border-t border-slate-800/80 text-xs text-indigo-300 flex items-center gap-1.5">
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            <span className="font-semibold">Cited Source:</span>
                            <a href={result.url} target="_blank" rel="noreferrer" className="underline hover:text-indigo-200 truncate">
                              {result.url}
                            </a>
                          </div>
                        );
                      }
                    }
                    return null;
                  })}
                  {m.role === "user" && (
                    <div className="mt-2 pt-2 border-t border-indigo-500/30 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleSaveMessageAsPrompt(m.content)}
                        className="flex items-center gap-1 text-[11px] text-indigo-200 hover:text-white bg-indigo-700/50 hover:bg-indigo-700 px-2 py-1 rounded-md transition-all border border-indigo-400/30"
                        title="Save prompt to library"
                      >
                        <Bookmark className="h-3 w-3" />
                        <span>Save Prompt</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}

          {isLoading && messages[messages.length - 1]?.role === "user" && (
            <div className="flex items-start gap-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-800 border border-slate-700 text-indigo-400">
                <Bot className="h-4 w-4" />
              </div>
              <div className="rounded-2xl rounded-tl-none bg-slate-900 border border-slate-800 px-5 py-4 text-sm text-slate-400 flex items-center gap-3">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                <span>Thinking & analyzing URLs...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        <div className="p-4 md:p-6 border-t border-slate-800 bg-slate-900/40 backdrop-blur">
          <form onSubmit={handleSubmit} className="flex flex-col gap-2 max-w-4xl mx-auto">
            {selectedPrompt && selectedPrompt.userInstruction && (
              <div className="flex flex-col gap-1 mb-1">
                <p className="text-xs text-slate-400 italic px-1">
                  💡 Hint: {selectedPrompt.userInstruction}
                </p>
              </div>
            )}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsPromptLibraryOpen(true);
                  fetchPrompts();
                  fetchUsers();
                }}
                className="flex items-center gap-2 rounded-2xl bg-slate-900 border border-slate-800 px-4 py-3.5 text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-all shrink-0 shadow-inner"
                title="Open Prompt Library"
              >
                <BookOpen className="h-4 w-4 text-indigo-400" />
                <span className="hidden sm:inline">Prompts</span>
              </button>
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={handleInputChange}
                placeholder={dynamicPlaceholder}
                className="flex-1 rounded-2xl bg-slate-900 border border-slate-800 px-5 py-3.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 shadow-inner"
              />
              <button
                type="submit"
                disabled={isLoading || (!input.trim() && !selectedPrompt)}
                className="flex items-center justify-center rounded-2xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50 transition-all"
              >
                <Send className="h-5 w-5" />
              </button>
            </div>
          </form>
        </div>
      </main>

      {isPromptLibraryOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-5xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between p-4 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-indigo-400" />
                <h2 className="text-lg font-bold text-white">Prompt Library</h2>
              </div>
              <button
                onClick={() => setIsPromptLibraryOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-800 bg-slate-950/40">
              <form onSubmit={handleCreatePrompt} className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Save New Prompt</h3>
                <div className="space-y-2.5">
                  <input
                    type="text"
                    value={newPromptTitle}
                    onChange={(e) => setNewPromptTitle(e.target.value)}
                    placeholder="1. Prompt Name (Title)..."
                    className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                  <textarea
                    value={newPromptText}
                    onChange={(e) => setNewPromptText(e.target.value)}
                    placeholder="2. AI Instruction (system prompt instructions)..."
                    rows={3}
                    className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none resize-y"
                  />
                  <textarea
                    value={newUserInstruction}
                    onChange={(e) => setNewUserInstruction(e.target.value)}
                    placeholder="3. User Instruction / Hint (what input the user should provide when using this prompt)..."
                    rows={2}
                    className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none resize-y"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!newPromptTitle.trim() || !newPromptText.trim()}
                    className="flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow transition-all disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Save Prompt</span>
                  </button>
                </div>
              </form>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">Your Saved Prompts</h3>
              {prompts.length === 0 ? (
                <div className="text-center py-8 text-slate-500 text-sm">
                  No saved prompts yet. Add one above or bookmark a chat message!
                </div>
              ) : (
                prompts.map((p) => {
                  const canManage = p.canManage;
                  return (
                    <div
                      key={p.id}
                      className="flex flex-col gap-2 p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 hover:border-indigo-500/40 transition-all group"
                    >
                      {p.associatedTables && Array.isArray(p.associatedTables) && p.associatedTables.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mb-1">
                          {p.associatedTables.map((tbl, i) => (
                            <span key={i} className="inline-flex items-center gap-1 rounded-md bg-emerald-950/80 border border-emerald-500/40 px-2 py-0.5 text-[11px] font-mono text-emerald-300">
                              <Globe className="h-3 w-3 shrink-0" />
                              <span>{tbl.logical_name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      {editingPromptId === p.id ? (
                        <form onSubmit={(e) => handleUpdatePrompt(e, p.id)} className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-400">Edit Prompt</h3>
                            <button
                              type="button"
                              onClick={() => setEditingPromptId(null)}
                              className="text-slate-400 hover:text-white text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                          <div className="space-y-2.5">
                            <input
                              type="text"
                              value={editPromptTitle}
                              onChange={(e) => setEditPromptTitle(e.target.value)}
                              placeholder="1. Prompt Name (Title)..."
                              className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                            />
                            <textarea
                              value={editPromptText}
                              onChange={(e) => setEditPromptText(e.target.value)}
                              placeholder="2. AI Instruction..."
                              rows={3}
                              className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none resize-y"
                            />
                            <textarea
                              value={editUserInstruction}
                              onChange={(e) => setEditUserInstruction(e.target.value)}
                              placeholder="3. User Instruction..."
                              rows={2}
                              className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none resize-y"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="submit"
                              disabled={!editPromptTitle.trim() || !editPromptText.trim()}
                              className="flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow transition-all disabled:opacity-50"
                            >
                              Save Changes
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0 flex-1 truncate">
                          <span className="font-semibold text-sm text-white truncate">{p.title}</span>
                          {p.is_shared && (
                            <span className="rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-medium shrink-0">
                              Shared
                            </span>
                          )}
                        </div>
                        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto shrink-0 py-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPrompt({ id: p.id, title: p.title, userInstruction: p.user_instruction });
                              setIsPromptLibraryOpen(false);
                            }}
                            className="whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg bg-indigo-600/20 text-indigo-300 hover:bg-indigo-600 hover:text-white text-xs font-medium transition-all"
                          >
                            Use
                          </button>
                          {p.associatedTables && p.associatedTables.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPromptTablesTarget({ promptId: p.id, promptTitle: p.title });
                                setIsPromptLibraryOpen(false);
                                setIsSavedTablesOpen(true);
                                fetchSavedTables(p.id);
                              }}
                              className="whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600 hover:text-white text-xs font-medium transition-all"
                              title="View Associated Tables"
                            >
                              Tables ({p.associatedTables.length})
                            </button>
                          )}
                          {canManage && (
                            <>
                              {p.prompt_text && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVisibleAiInstructionIds((prev) => ({
                                      ...prev,
                                      [p.id]: !prev[p.id],
                                    }));
                                  }}
                                  className="whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white text-xs font-medium transition-all"
                                  title="Toggle AI Instruction"
                                >
                                  {visibleAiInstructionIds[p.id] ? "Hide AI Instruction" : "AI Instruction"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPromptId(p.id);
                                  setEditPromptTitle(p.title);
                                  setEditPromptText(p.prompt_text || "");
                                  setEditUserInstruction(p.user_instruction || "");
                                }}
                                className="whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-indigo-400 transition-colors text-xs font-medium"
                                title="Edit prompt"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const tableCount = p.associatedTables ? p.associatedTables.length : 0;
                                  if (tableCount > 0) {
                                    setDuplicateTargetPrompt({ id: p.id, title: p.title, tableCount });
                                    setCopyTableData(true);
                                  } else {
                                    handleCopyPrompt(p.id, false);
                                  }
                                }}
                                className="whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white text-xs font-medium transition-all"
                                title="Copy / Duplicate prompt"
                              >
                                Copy
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleShare(p.id, p.is_shared)}
                                className={`whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                                  p.is_shared
                                    ? "bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600 hover:text-white"
                                    : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white"
                                }`}
                                title="Toggle Share Status"
                              >
                                {p.is_shared ? "Unshare" : "Share"}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setTransferTargetPrompt({ id: p.id, title: p.title });
                                  setSelectedTransferUserId("");
                                  await fetchUsers();
                                }}
                                className="whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white text-xs font-medium transition-all"
                                title="Transfer Management"
                              >
                                Transfer
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeletePrompt({ id: p.id, title: p.title })}
                                className="whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:bg-rose-500/10 hover:text-rose-400 transition-colors text-xs font-medium"
                                title="Delete prompt"
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      {p.user_instruction && (
                        <p className="text-xs text-indigo-200/90 bg-indigo-950/40 px-3 py-2 rounded-lg border border-indigo-900/50">
                          <span className="font-semibold">User Hint:</span> {p.user_instruction}
                        </p>
                      )}
                      {canManage && visibleAiInstructionIds[p.id] && p.prompt_text && (
                        <p className="text-xs text-slate-300 whitespace-pre-wrap max-h-48 overflow-y-auto bg-slate-900/60 p-2.5 rounded-lg border border-slate-800">
                          <span className="font-semibold text-slate-400">AI Instruction:</span> {p.prompt_text}
                        </p>
                      )}
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
      {transferTargetPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-white">Transfer Prompt Manager</h3>
              <button
                onClick={() => setTransferTargetPrompt(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <p className="text-sm text-slate-300">
                Prompt: <span className="font-semibold text-white">{transferTargetPrompt.title}</span>
              </p>
              <p className="text-xs text-amber-400/90 bg-amber-500/10 border border-amber-500/20 p-3 rounded-xl">
                ⚠️ Transferring management hands over edit, sharing, and delete rights to the selected user.
              </p>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-400">Select New Manager</label>
                <select
                  value={selectedTransferUserId}
                  onChange={(e) => setSelectedTransferUserId(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">Select new manager (user_id)...</option>
                  {availableUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.email} ({u.id})
                    </option>
                  ))}
                </select>
                {availableUsers.length === 0 && (
                  <p className="text-xs text-slate-500 italic mt-1">
                    No other registered users exist yet.
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setTransferTargetPrompt(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 hover:text-white transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleTransferManagement}
                disabled={!selectedTransferUserId || isTransferring}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shadow transition-all disabled:opacity-50 flex items-center gap-2"
              >
                {isTransferring && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Confirm Transfer</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {duplicateTargetPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-white">Duplicate Prompt</h3>
              <button
                onClick={() => setDuplicateTargetPrompt(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <p className="text-sm text-slate-300">
                Prompt: <span className="font-semibold text-white">{duplicateTargetPrompt.title}</span> ({duplicateTargetPrompt.tableCount} associated {duplicateTargetPrompt.tableCount === 1 ? 'table' : 'tables'})
              </p>
              <label className="flex items-center gap-3 p-3 rounded-xl bg-slate-950/80 border border-slate-800 cursor-pointer hover:border-indigo-500/40 transition-all">
                <input
                  type="checkbox"
                  checked={copyTableData}
                  onChange={(e) => setCopyTableData(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-sm font-medium text-slate-200">Also copy existing table data</span>
              </label>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDuplicateTargetPrompt(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 hover:text-white transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleCopyPrompt(duplicateTargetPrompt.id, copyTableData)}
                disabled={isDuplicating}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shadow transition-all disabled:opacity-50 flex items-center gap-2"
              >
                {isDuplicating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Duplicate Prompt</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {isSavedTablesOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between p-4 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Globe className="h-5 w-5 text-emerald-400" />
                <div>
                  <h2 className="text-lg font-bold text-white">
                    {selectedPromptTablesTarget ? `Tables for: ${selectedPromptTablesTarget.promptTitle}` : "Saved Tables Viewer"}
                  </h2>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {(() => {
                  const canManageAnyTable = savedTables.some((t) => t.canManage);
                  if (!canManageAnyTable) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => setIsTableMaintenanceOn((prev) => !prev)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all border ${
                        isTableMaintenanceOn
                          ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 hover:bg-amber-500/30'
                          : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700 hover:text-white'
                      }`}
                    >
                      Maintenance: {isTableMaintenanceOn ? "ON" : "OFF"}
                    </button>
                  );
                })()}
                {isTableMaintenanceOn && selectedPromptTablesTarget && savedTables.length > 0 && savedTables.some((t) => t.canManage) && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(`Clear all saved rows from all tables associated with "${selectedPromptTablesTarget.promptTitle}"?\n\nThis will delete all your stored data rows for this prompt (table structures will be kept). This action cannot be undone.`)) return;
                      try {
                        const res = await fetch(`/api/tables?promptId=${selectedPromptTablesTarget.promptId}`, {
                          method: 'DELETE',
                        });
                        if (res.ok) {
                          fetchSavedTables(selectedPromptTablesTarget.promptId);
                          alert('All tables for this prompt have been cleared successfully.');
                        } else {
                          const err = await res.json().catch(() => ({}));
                          alert(err.error || 'Failed to clear tables');
                        }
                      } catch (err) {
                        console.error('Failed to clear tables', err);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 hover:bg-rose-500/20 text-xs font-semibold transition-all"
                  >
                    Clear All Tables
                  </button>
                )}
              </div>
              <button
                onClick={() => {
                  setIsSavedTablesOpen(false);
                  setSelectedPromptTablesTarget(null);
                }}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-6">
              {loadingTables ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                </div>
              ) : savedTables.length === 0 ? (
                <div className="text-center py-12 text-slate-500 text-sm">
                  No saved tables found yet. Run a prompt that saves data to Neon tables!
                </div>
              ) : (
                savedTables.map((t, idx) => {
                  const safeRows = Array.isArray(t.rows) ? t.rows : [];
                  const safeCols = Array.isArray(t.columns) ? t.columns : [];
                  const tableKey = t.physical_table || t.logical_name || String(idx);

                  const filterState = tableFilters[tableKey] || { draftColumn: "ALL", draftQuery: "", chips: [] };
                  const sortState = tableSorts[tableKey] || null;

                  const cleanVal = (val: unknown) => String(val ?? "").replace(/\*\*/g, "").toLowerCase();

                  const filteredRows = safeRows.filter((row) => {
                    for (const chip of filterState.chips) {
                      const q = chip.value.toLowerCase().trim();
                      if (!q) continue;
                      if (chip.column === "ALL") {
                        const matchAny = safeCols.some((col) => cleanVal(row[col]).includes(q));
                        if (!matchAny) return false;
                      } else {
                        const cellVal = cleanVal(row[chip.column]);
                        if (!cellVal.includes(q)) return false;
                      }
                    }

                    const draftQ = filterState.draftQuery.toLowerCase().trim();
                    if (draftQ) {
                      if (filterState.draftColumn === "ALL") {
                        const matchAny = safeCols.some((col) => cleanVal(row[col]).includes(draftQ));
                        if (!matchAny) return false;
                      } else {
                        const cellVal = cleanVal(row[filterState.draftColumn]);
                        if (!cellVal.includes(draftQ)) return false;
                      }
                    }

                    return true;
                  });

                  const filteredAndSortedRows = [...filteredRows];
                  if (sortState !== null) {
                    const colName = safeCols[sortState.colIndex];
                    if (colName) {
                      filteredAndSortedRows.sort((rA, rB) => {
                        const valA = String(rA[colName] ?? "");
                        const valB = String(rB[colName] ?? "");
                        return compareTableValues(valA, valB, sortState.direction);
                      });
                    }
                  }

                  return (
                    <div key={idx} className="rounded-xl bg-slate-800/40 border border-slate-700/60 p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <span className="text-xs uppercase tracking-wider text-indigo-400 font-semibold">{t.prompt_title}</span>
                          <h3 className="text-base font-bold text-white font-mono">{t.logical_name}</h3>
                        </div>
                        <div className="flex items-center gap-2">
                          {isTableMaintenanceOn && t.canManage && (
                            <button
                              type="button"
                              onClick={() => {
                                setAddingRowTable(tableKey);
                                setNewRowValues({});
                              }}
                              className="flex items-center gap-1 rounded-lg bg-indigo-600/20 border border-indigo-500/40 px-3 py-1.5 text-xs font-semibold text-indigo-300 hover:bg-indigo-600 hover:text-white transition-all"
                            >
                              + Add Row
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => exportTableCSV(t.logical_name, safeCols, filteredAndSortedRows)}
                            className="flex items-center gap-1 rounded-lg bg-emerald-600/20 border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-600 hover:text-white transition-all"
                          >
                            Export CSV
                          </button>
                        </div>
                      </div>

                      {/* Filter Toolbar pinned outside and above overflow-x-auto */}
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <select
                          value={filterState.draftColumn}
                          onChange={(e) => {
                            const newCol = e.target.value;
                            setTableFilters((prev) => ({
                              ...prev,
                              [tableKey]: { ...filterState, draftColumn: newCol },
                            }));
                          }}
                          className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                        >
                          <option value="ALL">All Columns</option>
                          {safeCols.map((col, cIdx) => {
                            const headerLabel = (t.headers && t.headers[cIdx]) || col;
                            return (
                              <option key={cIdx} value={col}>
                                {headerLabel}
                              </option>
                            );
                          })}
                        </select>

                        <input
                          type="text"
                          value={filterState.draftQuery}
                          onChange={(e) => {
                            const newQ = e.target.value;
                            setTableFilters((prev) => ({
                              ...prev,
                              [tableKey]: { ...filterState, draftQuery: newQ },
                            }));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddChip(tableKey, t, safeCols);
                            }
                          }}
                          placeholder="Filter value..."
                          className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none flex-1 min-w-[180px]"
                        />

                        <button
                          type="button"
                          disabled={!filterState.draftQuery.trim()}
                          onClick={() => handleAddChip(tableKey, t, safeCols)}
                          className="shrink-0 rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                        >
                          + Add Filter
                        </button>

                        <span className="text-xs text-slate-400 font-mono ml-1">
                          Showing {filteredAndSortedRows.length} of {safeRows.length} rows
                        </span>

                        {(filterState.chips.length > 0 || filterState.draftQuery.length > 0) && (
                          <button
                            type="button"
                            onClick={() => {
                              setTableFilters((prev) => ({
                                ...prev,
                                [tableKey]: { ...filterState, draftQuery: "", chips: [] },
                              }));
                            }}
                            className="text-xs text-slate-400 hover:text-white underline ml-auto"
                          >
                            Clear all
                          </button>
                        )}
                      </div>

                      {/* Active Filter Chips Bar Directly Below the Toolbar */}
                      {filterState.chips.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 mb-2">
                          {filterState.chips.map((chip) => (
                            <span
                              key={chip.id}
                              className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 border border-slate-700 px-2.5 py-1 text-xs text-slate-200"
                            >
                              <span className="font-medium text-indigo-300">{chip.columnLabel}:</span>
                              <span>{chip.value}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setTableFilters((prev) => ({
                                    ...prev,
                                    [tableKey]: {
                                      ...filterState,
                                      chips: filterState.chips.filter((c) => c.id !== chip.id),
                                    },
                                  }));
                                }}
                                className="text-slate-400 hover:text-white font-bold ml-0.5"
                                title="Remove filter chip"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="overflow-x-auto rounded-xl border border-slate-800">
                        <table className="w-full border-collapse text-left text-xs font-mono">
                          <thead className="bg-slate-900 text-slate-300 uppercase tracking-wider border-b border-slate-800">
                            <tr>
                              {safeCols.map((col, cIdx) => {
                                const headerLabel = (t.headers && t.headers[cIdx]) || col;
                                const isSorted = sortState && sortState.colIndex === cIdx;
                                const direction = isSorted ? sortState.direction : null;
                                return (
                                  <th
                                    key={cIdx}
                                    onClick={() => {
                                      setTableSorts((prev) => {
                                        const current = prev[tableKey];
                                        if (!current || current.colIndex !== cIdx) {
                                          return { ...prev, [tableKey]: { colIndex: cIdx, direction: "asc" } };
                                        }
                                        if (current.direction === "asc") {
                                          return { ...prev, [tableKey]: { colIndex: cIdx, direction: "desc" } };
                                        }
                                        return { ...prev, [tableKey]: null };
                                      });
                                    }}
                                    className="px-3 py-2.5 font-semibold cursor-pointer select-none hover:bg-slate-800 transition-colors whitespace-nowrap"
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <span>{headerLabel}</span>
                                      <span className="text-[10px] text-indigo-400">
                                        {direction === "asc" ? "▲" : direction === "desc" ? "▼" : ""}
                                      </span>
                                    </div>
                                  </th>
                                );
                              })}
                              {t.canManage && isTableMaintenanceOn && (
                                <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">Actions</th>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800 bg-slate-950/60">
                            {addingRowTable === tableKey && (
                              <tr className="bg-indigo-950/30 border-b border-indigo-900/50">
                                {safeCols.map((col, cIdx) => {
                                  const headerLabel = (t.headers && t.headers[cIdx]) || col;
                                  return (
                                    <td key={cIdx} className="px-3 py-2">
                                      <input
                                        type="text"
                                        placeholder={headerLabel}
                                        value={newRowValues[col] || ""}
                                        onChange={(e) => setNewRowValues({ ...newRowValues, [col]: e.target.value })}
                                        className="w-full rounded bg-slate-900 border border-indigo-500/50 px-2 py-1 text-xs text-white placeholder-slate-500 focus:border-indigo-400 focus:outline-none"
                                      />
                                    </td>
                                  );
                                })}
                                {t.canManage && isTableMaintenanceOn && (
                                  <td className="px-3 py-2 text-right whitespace-nowrap">
                                    <div className="flex items-center justify-end gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isSavingNewRow}
                                        onClick={() => handleSaveNewRow(t.physical_table, selectedPromptTablesTarget?.promptId)}
                                        className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 transition-all disabled:opacity-50"
                                      >
                                        Save
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setAddingRowTable(null);
                                          setNewRowValues({});
                                        }}
                                        className="rounded bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-700 transition-all"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  </td>
                                )}
                              </tr>
                            )}
                            {filteredAndSortedRows.length === 0 && addingRowTable !== tableKey ? (
                              <tr>
                                <td colSpan={(safeCols.length || 1) + (t.canManage && isTableMaintenanceOn ? 1 : 0)} className="px-3 py-4 text-center text-slate-500 text-xs">
                                  {safeRows.length === 0 ? "No rows saved yet — run this prompt to populate data." : "No matching rows found."}
                                </td>
                              </tr>
                            ) : (
                              filteredAndSortedRows.map((row, rIdx) => {
                                const rowKey = `${tableKey}-${row.id ?? rIdx}`;
                                const isEditing = editingTableRowKey === rowKey;
                                return (
                                  <tr key={rIdx} className="hover:bg-slate-800/40 transition-colors">
                                    {safeCols.map((col, cIdx) => (
                                      <td key={cIdx} className="px-3 py-2 text-slate-300 truncate max-w-xs" title={String(row[col] ?? "")}>
                                        {isEditing ? (
                                          <input
                                            type="text"
                                            value={editRowData[col] !== undefined ? editRowData[col] : String(row[col] ?? "")}
                                            onChange={(e) => setEditRowData({ ...editRowData, [col]: e.target.value })}
                                            className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-white focus:border-indigo-500 focus:outline-none"
                                          />
                                        ) : (
                                          String(row[col] ?? "")
                                        )}
                                      </td>
                                    ))}
                                    {t.canManage && isTableMaintenanceOn && (
                                      <td className="px-3 py-2 text-right whitespace-nowrap">
                                        {isEditing ? (
                                          <div className="flex items-center justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => handleSaveRow(t.physical_table, row.id, selectedPromptTablesTarget?.promptId)}
                                              className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 transition-all"
                                            >
                                              Save
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingTableRowKey(null);
                                                setEditRowData({});
                                              }}
                                              className="rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-700 transition-all"
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        ) : (
                                          <div className="flex items-center justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingTableRowKey(rowKey);
                                                const initial: Record<string, string> = {};
                                                safeCols.forEach((col) => {
                                                  initial[col] = String(row[col] ?? "");
                                                });
                                                setEditRowData(initial);
                                              }}
                                              className="rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-indigo-300 hover:bg-slate-700 hover:text-indigo-200 transition-all"
                                            >
                                              Edit
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteRow(t.physical_table, row.id, selectedPromptTablesTarget?.promptId)}
                                              className="rounded bg-rose-500/10 border border-rose-500/30 px-2 py-1 text-[11px] font-medium text-rose-400 hover:bg-rose-500/20 transition-all"
                                            >
                                              Delete
                                            </button>
                                          </div>
                                        )}
                                      </td>
                                    )}
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
      {isChangePasswordOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-400">
                  <KeyRound className="h-5 w-5" />
                </div>
                <h3 className="text-lg font-bold text-white">Change Password</h3>
              </div>
              <button type="button" onClick={() => setIsChangePasswordOpen(false)} className="text-slate-400 hover:text-white p-1 rounded-lg">
                <X className="h-5 w-5" />
              </button>
            </div>
            {passwordFeedback && (
              <div className={`p-3 rounded-xl text-xs font-medium border ${passwordFeedback.type === "success" ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-rose-500/10 border-rose-500/30 text-rose-400"}`}>
                {passwordFeedback.text}
              </div>
            )}
            <form onSubmit={async (e) => {
              e.preventDefault();
              setPasswordFeedback(null);
              if (newPassword.length < 8) {
                setPasswordFeedback({ type: "error", text: "New password must be at least 8 characters long." });
                return;
              }
              if (newPassword !== confirmNewPassword) {
                setPasswordFeedback({ type: "error", text: "New passwords do not match." });
                return;
              }
              setIsChangingPassword(true);
              try {
                const res = await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: false });
                if (res?.error) {
                  setPasswordFeedback({ type: "error", text: res.error.message || "Failed to update password." });
                } else {
                  setPasswordFeedback({ type: "success", text: "Password updated successfully!" });
                  setCurrentPassword("");
                  setNewPassword("");
                  setConfirmNewPassword("");
                  setTimeout(() => { setIsChangePasswordOpen(false); setPasswordFeedback(null); }, 1500);
                }
              } catch (err: unknown) {
                setPasswordFeedback({ type: "error", text: err instanceof Error ? err.message : "Failed to update password." });
              } finally {
                setIsChangingPassword(false);
              }
            }} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Current Password</label>
                <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="••••••••" className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">New Password (min 8 characters)</label>
                <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="••••••••" className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Confirm New Password</label>
                <input type="password" required value={confirmNewPassword} onChange={(e) => setConfirmNewPassword(e.target.value)} placeholder="••••••••" className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none" />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setIsChangePasswordOpen(false)} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300">Close</button>
                <button type="submit" disabled={isChangingPassword} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shadow disabled:opacity-50 flex items-center gap-2">
                  {isChangingPassword && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Update Password</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}


