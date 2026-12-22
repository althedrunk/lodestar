import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { refreshLibrary } from "./library.ts";
import { AlbumPage } from "./pages/Album.tsx";
import { ArtistPage } from "./pages/Artist.tsx";
import { FindArtist } from "./names.tsx";
import { HomePage } from "./pages/Home.tsx";
import { ImportPage } from "./pages/Import.tsx";
import { StatsPage } from "./pages/Stats.tsx";
import { PlaylistPage } from "./pages/Playlist.tsx";
import { PlaylistDialogs } from "./playlistui.tsx";
import { LibraryPage } from "./pages/Library.tsx";
import { SearchPage } from "./pages/Search.tsx";
import { DiscoverPage } from "./pages/Discover.tsx";
import { SignInPage } from "./pages/SignIn.tsx";
import { WelcomePage } from "./pages/Welcome.tsx";
import { SettingsPage } from "./pages/Settings.tsx";
import { NowPlaying } from "./nowplaying.tsx";
import { useNowPlayingOpen } from "./ui.ts";
import { setUser } from "./user.ts";
import { Link, navigate, pageKey, useLocation } from "./router.tsx";
import { MobileNav, PlayerBar, Sidebar, Toasts, TopBar } from "./shell.tsx";
import { usePlayer } from "./player.ts";

function Page() {
  const { pathname, searchParams } = useLocation();
  const [, section, id] = pathname.split("/");
  if (pathname === "/") return <HomePage />;
  if (section === "search") return <SearchPage />;
  if (section === "discover") return <DiscoverPage />;
  if (section === "library") return <LibraryPage />;
  if (section === "settings") return <SettingsPage />;
  if (section === "import") return <ImportPage />;
  if (section === "stats") return <StatsPage />;
  if (section === "album" && id) return <AlbumPage id={decodeURIComponent(id)} />;
  if (section === "playlist" && id) return <PlaylistPage key={id} id={Number(id)} />;
  if (section === "artist" && id) return <ArtistPage id={decodeURIComponent(id)} />;
  if (section === "artist" && searchParams.get("name")) return <FindArtist name={searchParams.get("name")!} />;
  return (
    <div className="page">
      <h1 className="page-title">Nothing here</h1>
      <p className="lede">That page doesn't exist. <Link to="/">Go home</Link>.</p>
    </div>
  );
}

export function App() {
  const [status, setStatus] = useState<"checking" | "welcome" | "connect" | "in" | "out">("checking");
  // Signed in: carry on, unless InfiniDysk or Prowlarr still needs setting up.
  const enter = async () => {
    const { connected } = await api.setup().catch(() => ({ connected: { infinidysk: true, prowlarr: true } }));
    setStatus(connected.infinidysk && connected.prowlarr ? "in" : "connect");
  };
  const hasPlayer = usePlayer((s) => s.queue.length > 0 || s.preview !== null);
  const nowPlaying = useNowPlayingOpen();
  const location = useLocation();

  useEffect(() => {
    api.setup().then(async ({ needsAccount, connected }) => {
      if (needsAccount) return setStatus("welcome");
      const { user } = await api.session();
      setUser(user);
      setStatus(connected.infinidysk && connected.prowlarr ? "in" : "connect");
    }).catch(() => setStatus("out"));
    const onSignedOut = () => { setUser(null); setStatus("out"); };
    window.addEventListener("lodestar:signed-out", onSignedOut);
    return () => window.removeEventListener("lodestar:signed-out", onSignedOut);
  }, []);

  useEffect(() => {
    if (status === "in" || status === "connect") void refreshLibrary().catch(() => {});
  }, [status]);

  if (status === "checking") return <div className="boot" aria-busy="true" />;
  if (status === "welcome") return <WelcomePage onDone={() => { navigate("/", { replace: true }); setStatus("in"); }} />;
  if (status === "connect") return <WelcomePage startAt="infinidysk" onDone={() => { navigate("/", { replace: true }); setStatus("in"); }} />;
  if (status === "out") return <SignInPage onSignedIn={(user) => { setUser(user); void enter(); }} />;

  return (
    <div className={`app ${hasPlayer ? "with-player" : ""}`}>
      <Sidebar />
      <main className="main">
        <TopBar />
        <div key={pageKey(location.pathname)} className="route"><Page /></div>
      </main>
      <PlayerBar />
      {nowPlaying && <NowPlaying />}
      <MobileNav />
      <PlaylistDialogs />
      <Toasts />
    </div>
  );
}
