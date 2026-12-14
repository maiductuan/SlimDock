import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { X } from "lucide-react";
import { api } from "./api";
import { Sidebar } from "./components/Sidebar";
import { SetupWizard } from "./components/SetupWizard";
import { MigrationModal } from "./components/MigrationModal";
import { UpdateModal } from "./components/UpdateModal";
import { Dashboard } from "./pages/Dashboard";
import { Containers } from "./pages/Containers";
import { Images } from "./pages/Images";
import { Volumes } from "./pages/Volumes";
import { Networks } from "./pages/Networks";
import { DiskOptimizer } from "./pages/DiskOptimizer";
import { Settings } from "./pages/Settings";
import type {
  AppConfig,
  ContainerSummary,
  DiskOverview,
  EnvironmentStatus,
  ImageSummary,
  MigrationProgressEvent,
  NavTab,
  NetworkSummary,
  OverviewInfo,
  ProvisionProgress,
  ProxyStatus,
  PullProgressEvent,
  ReclaimResult,
  SetupProgress,
  UpdateInfo,
  UpdateProgressEvent,
  VolumeSummary,
} from "./types";

export type ThemeMode = "light" | "dark";

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    return localStorage.getItem("slimdock-theme") === "dark"
      ? "dark"
      : "light";
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("slimdock-theme", theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }, []);

  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  const activeTabRef = useRef<NavTab>("dashboard");
  activeTabRef.current = activeTab;

  const [overview, setOverview] = useState<OverviewInfo | null>(null);
  const [containers, setContainers] = useState<ContainerSummary[]>([]);
  const [images, setImages] = useState<ImageSummary[]>([]);
  const [volumes, setVolumes] = useState<VolumeSummary[]>([]);
  const [networks, setNetworks] = useState<NetworkSummary[]>([]);
  const [disk, setDisk] = useState<DiskOverview | null>(null);
  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);
  const appConfigRef = useRef<AppConfig | null>(null);
  appConfigRef.current = appConfig;
  const [proxyStatus, setProxyStatus] = useState<ProxyStatus | null>(null);
  const [envStatus, setEnvStatus] = useState<EnvironmentStatus | null>(null);
  const [showSetupWizard, setShowSetupWizard] = useState(false);
  const [showMigrationModal, setShowMigrationModal] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] =
    useState<UpdateProgressEvent | null>(null);
  const [setupProgress, setSetupProgress] = useState<SetupProgress | null>(
    null
  );
  const [provisionProgress, setProvisionProgress] =
    useState<ProvisionProgress | null>(null);
  const [pullProgress, setPullProgress] = useState<PullProgressEvent | null>(
    null
  );
  const [migrationProgress, setMigrationProgress] =
    useState<MigrationProgressEvent | null>(null);

  const [busyEngine, setBusyEngine] = useState(false);
  const [trimBusy, setTrimBusy] = useState(false);
  const [lastTrim, setLastTrim] = useState<ReclaimResult | null>(null);
  const [bannerErr, setBannerErr] = useState<string | null>(null);

  const [loadingTab, setLoadingTab] = useState<NavTab | null>(null);
  const [loadedTabs, setLoadedTabs] = useState<Partial<Record<NavTab, boolean>>>(
    {}
  );
  const loadedTabsRef = useRef<Partial<Record<NavTab, boolean>>>({});
  loadedTabsRef.current = loadedTabs;

  const overviewPromiseRef = useRef<Promise<OverviewInfo | null> | null>(null);
  const lastOverviewFetchRef = useRef(0);
  const tabFetchSeqRef = useRef(0);
  const lastTabFetchRef = useRef<Partial<Record<NavTab, number>>>({});
  const engineStateRef = useRef<string | undefined>(undefined);
  engineStateRef.current = overview?.engine_state.state;
  const prevEngineStateRef = useRef<string | undefined>(undefined);
  const autoWizardPromptedRef = useRef(false);

  const refreshEnv = useCallback(async () => {
    try {
      const env = await api.checkEnvironment();
      setEnvStatus(env);
      return env;
    } catch {
      return null;
    }
  }, []);

  const handleCheckUpdates = useCallback(async (openModal = false) => {
    setCheckingUpdate(true);
    try {
      const info = await api.checkForUpdates();
      setUpdateInfo(info);
      if (openModal) {
        setShowUpdateModal(true);
      }
      return info;
    } catch (e) {
      if (openModal) {
        setBannerErr(String(e));
      }
      return null;
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  const refreshOverview = useCallback(
    async (forceConfig = false): Promise<OverviewInfo | null> => {
      api.getProxyStatus().then(setProxyStatus).catch(() => {});
      if (forceConfig || !appConfigRef.current) {
        api.getAppConfig().then(setAppConfig).catch(() => {});
      }

      if (overviewPromiseRef.current && !forceConfig) {
        return overviewPromiseRef.current;
      }

      let task: Promise<OverviewInfo | null> | null = null;
      task = (async () => {
        try {
          const ov = await api.getOverview();
          setOverview(ov);
          engineStateRef.current = ov.engine_state.state;
          lastOverviewFetchRef.current = Date.now();
          setBannerErr(null);
          return ov;
        } catch (e) {
          setBannerErr(String(e));
          return null;
        } finally {
          if (overviewPromiseRef.current === task) {
            overviewPromiseRef.current = null;
          }
        }
      })();
      overviewPromiseRef.current = task;
      return task;
    },
    []
  );

  const refreshTabData = useCallback(
    async (tab: NavTab, includeDisk = true, showLoading = false) => {
      const seq = ++tabFetchSeqRef.current;
      if (showLoading) {
        setLoadingTab(tab);
      }
      try {
        if (engineStateRef.current && engineStateRef.current !== "Running") {
          setLoadedTabs((prev) => ({ ...prev, [tab]: true }));
          return;
        }
        if (tab === "dashboard" || tab === "disk") {
          if (includeDisk) {
            setDisk(await api.getDiskOverview());
          }
        } else if (tab === "containers") {
          setContainers(await api.listContainers());
        } else if (tab === "images") {
          setImages(await api.listImages());
        } else if (tab === "volumes") {
          setVolumes(await api.listVolumes());
        } else if (tab === "networks") {
          const [nets, ctrs] = await Promise.all([
            api.listNetworks(),
            api.listContainers(),
          ]);
          setNetworks(nets);
          setContainers(ctrs);
        }
        lastTabFetchRef.current[tab] = Date.now();
        setLoadedTabs((prev) => ({ ...prev, [tab]: true }));
        setBannerErr(null);
      } catch (e) {
        if (!engineStateRef.current || engineStateRef.current === "Running") {
          setBannerErr(String(e));
        }
      } finally {
        if (tabFetchSeqRef.current === seq) {
          setLoadingTab(null);
        }
      }
    },
    []
  );

  const refreshAll = useCallback(
    async (
      includeDisk = true,
      forceConfig = false,
      showLoading = false
    ) => {
      const targetTab = activeTabRef.current;
      const ov = await refreshOverview(forceConfig);
      if (ov && ov.engine_state.state === "Running") {
        if (targetTab === "dashboard") {
          setLoadedTabs((prev) => ({ ...prev, dashboard: true }));
          setLoadingTab(null);
          if (includeDisk) {
            void refreshTabData("dashboard", true, false);
          }
        } else {
          await refreshTabData(targetTab, includeDisk, showLoading);
        }
      } else {
        setLoadedTabs((prev) => ({ ...prev, [targetTab]: true }));
        setLoadingTab(null);
      }
    },
    [refreshOverview, refreshTabData]
  );

  // Initial environment readiness check (prompts SetupWizard only when VM/WSL2 setup is needed, never for optional CLI)
  useEffect(() => {
    api.getProxyStatus().then(setProxyStatus).catch(() => {});
    api.getAppConfig().then(setAppConfig).catch(() => {});
    refreshEnv().then((env) => {
      if (
        env &&
        env.recommended_action !== "Ready" &&
        env.recommended_action !== "InstallCliOnly" &&
        !autoWizardPromptedRef.current
      ) {
        autoWizardPromptedRef.current = true;
        setShowSetupWizard(true);
      }
    });
  }, [refreshEnv]);

  // Silent startup update check (2.5s delay so startup stays instant)
  useEffect(() => {
    const timer = setTimeout(() => {
      handleCheckUpdates(false);
    }, 2500);
    return () => clearTimeout(timer);
  }, [handleCheckUpdates]);

  // Initial load + non-blocking per-tab load with 15s freshness cache
  useEffect(() => {
    const currentState = engineStateRef.current;
    if (!currentState) {
      refreshAll(true, false, true);
      return;
    }

    if (Date.now() - lastOverviewFetchRef.current > 15000) {
      refreshOverview(false);
    }

    if (currentState !== "Running") {
      setLoadedTabs((prev) =>
        prev[activeTab] ? prev : { ...prev, [activeTab]: true }
      );
      setLoadingTab(null);
      return;
    }

    const isStale =
      !loadedTabsRef.current[activeTab] ||
      Date.now() - (lastTabFetchRef.current[activeTab] ?? 0) > 15000;
    if (isStale) {
      if (activeTab === "dashboard") {
        setLoadedTabs((prev) =>
          prev.dashboard ? prev : { ...prev, dashboard: true }
        );
        setLoadingTab(null);
        void refreshTabData("dashboard", true, false);
      } else {
        refreshTabData(activeTab, true, true);
      }
    } else {
      setLoadingTab(null);
    }
  }, [activeTab, refreshAll, refreshOverview, refreshTabData]);

  // Refresh active tab automatically if engine transitions into Running
  const engineStateTag = overview?.engine_state.state;
  useEffect(() => {
    const prev = prevEngineStateRef.current;
    prevEngineStateRef.current = engineStateTag;
    if (prev && prev !== "Running" && engineStateTag === "Running") {
      refreshTabData(
        activeTabRef.current,
        true,
        activeTabRef.current !== "dashboard"
      );
    }
  }, [engineStateTag, refreshTabData]);

  // Calm, visibility-aware polling:
  // - Starting/Provisioning: 1.5s until engine settles into Running/Stopped
  // - Overview: 15s on dashboard/containers when Running, 30s otherwise
  // - Containers list: 10s only when actively viewing Containers & Running
  // - Static tabs (Images/Volumes/Networks/Disk/Settings): never auto-polled in background
  useEffect(() => {
    const overviewMs =
      engineStateTag === "Starting" || engineStateTag === "Provisioning"
        ? 1500
        : engineStateTag === "Running" &&
          (activeTab === "dashboard" || activeTab === "containers")
        ? 15000
        : 30000;

    const overviewTimer = setInterval(() => {
      if (!document.hidden) {
        refreshOverview(false);
      }
    }, overviewMs);

    const containersTimer =
      activeTab === "containers" && engineStateTag === "Running"
        ? setInterval(() => {
            if (!document.hidden) {
              refreshTabData("containers", false, false);
            }
          }, 10000)
        : null;

    const onVisibility = () => {
      if (document.hidden) return;
      if (Date.now() - lastOverviewFetchRef.current > 10000) {
        refreshOverview(false);
      }
      if (
        engineStateRef.current === "Running" &&
        Date.now() - (lastTabFetchRef.current[activeTabRef.current] ?? 0) > 15000
      ) {
        refreshTabData(activeTabRef.current, false, false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearInterval(overviewTimer);
      if (containersTimer) clearInterval(containersTimer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeTab, engineStateTag, refreshOverview, refreshTabData]);

  useEffect(() => {
    const unlistenSetup = listen<SetupProgress>("setup-progress", (ev) => {
      setSetupProgress(ev.payload);
    });
    const unlistenProv = listen<ProvisionProgress>(
      "provision-progress",
      (ev) => {
        setProvisionProgress(ev.payload);
      }
    );
    const unlistenPull = listen<PullProgressEvent>("pull-progress", (ev) => {
      setPullProgress(ev.payload);
    });
    const unlistenMigration = listen<MigrationProgressEvent>(
      "migration-progress",
      (ev) => {
        setMigrationProgress(ev.payload);
      }
    );
    const unlistenUpdate = listen<UpdateProgressEvent>(
      "update-progress",
      (ev) => {
        setUpdateProgress(ev.payload);
      }
    );
    return () => {
      unlistenSetup.then((fn) => fn());
      unlistenProv.then((fn) => fn());
      unlistenPull.then((fn) => fn());
      unlistenMigration.then((fn) => fn());
      unlistenUpdate.then((fn) => fn());
    };
  }, []);

  async function handleStartEngine() {
    if (overview?.engine_state.state === "NotInstalled") {
      await refreshEnv();
      setShowSetupWizard(true);
      return;
    }
    setBusyEngine(true);
    setBannerErr(null);
    try {
      await api.startEngine();
      await refreshAll(true);
    } catch (e) {
      setBannerErr(String(e));
    } finally {
      setBusyEngine(false);
    }
  }

  async function handleSleepEngine() {
    setBusyEngine(true);
    setBannerErr(null);
    try {
      await api.sleepEngine();
      await refreshAll(false);
    } catch (e) {
      setBannerErr(String(e));
    } finally {
      setBusyEngine(false);
    }
  }

  async function handleQuickTrim() {
    setTrimBusy(true);
    setBannerErr(null);
    try {
      const res = await api.runFstrim();
      setLastTrim(res);
      await refreshAll(true);
    } catch (e) {
      setBannerErr(String(e));
    } finally {
      setTrimBusy(false);
    }
  }

  return (
    <div className="h-screen w-screen flex bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100 overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        overview={overview}
        busyEngine={busyEngine}
        onStartEngine={handleStartEngine}
        onSleepEngine={handleSleepEngine}
        theme={theme}
        onToggleTheme={toggleTheme}
        updateInfo={updateInfo}
        onOpenUpdate={() => setShowUpdateModal(true)}
      />

      <main className="flex-1 overflow-y-auto p-6 relative">
        {bannerErr && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-4 py-2.5 text-xs flex items-center justify-between gap-2">
            <span className="break-all">{bannerErr}</span>
            <button
              onClick={() => setBannerErr(null)}
              className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-500/20 shrink-0"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {activeTab === "dashboard" && (
          <Dashboard
            overview={overview}
            disk={disk}
            proxyStatus={proxyStatus}
            envStatus={envStatus}
            loading={!loadedTabs.dashboard}
            refreshing={loadingTab === "dashboard"}
            busyEngine={busyEngine}
            trimBusy={trimBusy}
            lastTrim={lastTrim}
            onRefresh={() => refreshAll(true, false, true)}
            onStartEngine={handleStartEngine}
            onSleepEngine={handleSleepEngine}
            onQuickTrim={handleQuickTrim}
            onOpenSetup={() => {
              refreshEnv();
              setShowSetupWizard(true);
            }}
            onNavigate={setActiveTab}
          />
        )}

        {activeTab === "containers" && (
          <Containers
            containers={containers}
            loading={!loadedTabs.containers}
            refreshing={loadingTab === "containers"}
            onRefresh={() => refreshAll(false, false, true)}
          />
        )}

        {activeTab === "images" && (
          <Images
            images={images}
            pullProgress={pullProgress}
            loading={!loadedTabs.images}
            refreshing={loadingTab === "images"}
            onRefresh={() => refreshAll(false, false, true)}
          />
        )}

        {activeTab === "volumes" && (
          <Volumes
            volumes={volumes}
            loading={!loadedTabs.volumes}
            refreshing={loadingTab === "volumes"}
            onRefresh={() => refreshAll(false, false, true)}
            onOpenMigration={() => setShowMigrationModal(true)}
          />
        )}

        {activeTab === "networks" && (
          <Networks
            networks={networks}
            containers={containers}
            loading={!loadedTabs.networks}
            refreshing={loadingTab === "networks"}
            onRefresh={() => refreshAll(false, false, true)}
          />
        )}

        {activeTab === "disk" && (
          <DiskOptimizer
            disk={disk}
            appConfig={appConfig}
            platform={overview?.platform ?? envStatus?.platform ?? "windows"}
            loading={!loadedTabs.disk}
            refreshing={loadingTab === "disk"}
            onRefresh={() => refreshAll(true, false, true)}
          />
        )}

        {activeTab === "settings" && (
          <Settings
            appConfig={appConfig}
            proxyStatus={proxyStatus}
            envStatus={envStatus}
            provisionProgress={provisionProgress}
            updateInfo={updateInfo}
            checkingUpdate={checkingUpdate}
            appVersion={overview?.app_version ?? updateInfo?.current_version ?? ""}
            onEngineChanged={() => {
              refreshEnv();
              refreshAll(true, true);
            }}
            onOpenSetup={() => {
              refreshEnv();
              setShowSetupWizard(true);
            }}
            onOpenMigration={() => setShowMigrationModal(true)}
            onCheckUpdates={() => handleCheckUpdates(true)}
            onOpenUpdate={() => setShowUpdateModal(true)}
          />
        )}
      </main>

      {showSetupWizard && envStatus && (
        <SetupWizard
          envStatus={envStatus}
          setupProgress={setupProgress}
          provisionProgress={provisionProgress}
          onRefreshEnv={refreshEnv}
          onCompleted={() => refreshAll(true, true)}
          onClose={() => setShowSetupWizard(false)}
        />
      )}

      {showMigrationModal && (
        <MigrationModal
          migrationProgress={migrationProgress}
          onCompleted={() => refreshAll(true)}
          onClose={() => {
            setShowMigrationModal(false);
            setMigrationProgress(null);
          }}
        />
      )}

      {showUpdateModal && (
        <UpdateModal
          updateInfo={updateInfo}
          checking={checkingUpdate}
          updateProgress={updateProgress}
          onCheckAgain={() => handleCheckUpdates(false)}
          onClose={() => {
            setShowUpdateModal(false);
            setUpdateProgress(null);
          }}
        />
      )}
    </div>
  );
}
