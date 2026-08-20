import MapView from "./components/MapView";
import Chat from "./components/Chat";
import ElevationProfile from "./components/ElevationProfile";
import RoutePanel from "./components/RoutePanel";

export default function App() {
  return (
    <div className="app-grid">
      <div className="map-area">
        <MapView />
        <RoutePanel />
      </div>
      <ElevationProfile />
      <Chat />
    </div>
  );
}
