import { useEffect, useState, useCallback } from 'react';
import { 
  MapContainer, 
  TileLayer, 
  Marker, 
  Popup, 
  useMap, 
  useMapEvents, 
  LayersControl, 
  Polyline 
} from 'react-leaflet';
import L, { type LatLngBoundsExpression } from 'leaflet'; 
import 'leaflet/dist/leaflet.css';
import axios from 'axios';

const CAMPUS_BOUNDS: LatLngBoundsExpression = [
  [23.1300, 77.5610], 
  [23.1365, 77.5665]  
];

const PathHelper = ({ onSave }: { onSave: () => void }) => {
  const [firstClick, setFirstClick] = useState<L.LatLng | null>(null);

  useMapEvents({
    click(e) {
      if (!firstClick) {
        setFirstClick(e.latlng);
        console.log("Start point set. Now click the end of this sidewalk segment.");
      } else {
        const segment = {
          start_lat: firstClick.lat,
          start_lng: firstClick.lng,
          end_lat: e.latlng.lat,
          end_lng: e.latlng.lng
        };
        axios.post('http://localhost:5000/api/save-path', segment)
          .then(() => {
            setFirstClick(null);
            onSave(); 
          })
          .catch(err => console.error("Save failed:", err));
      }
    },
  });
  return null;
};

const CustomRouter = ({ start, end, setRoute, setStats }: { start: any, end: any, setRoute: any, setStats: any }) => {
  const map = useMap();

  useEffect(() => {
    if (!start || !end) return;

    axios.get('http://localhost:5000/api/route', {
      params: {
        startLat: start.lat,
        startLng: start.lng,
        endLat: end.lat,
        endLng: end.lng
      }
    })
    .then(res => {
      setRoute(res.data.path);
      setStats({ distance: res.data.totalDistance });
      if (res.data.path.length > 0) map.fitBounds(res.data.path, { padding: [50, 50] });
    })
    .catch(() => {
      alert("No sidewalk connection found! Connect your green lines better.");
      setRoute([]);
      setStats(null);
    });
  }, [start, end, map, setRoute, setStats]);

  return null;
};

const LocationMarker = () => {
  const map = useMap();
  const [pos, setPos] = useState<L.LatLng | null>(null);

  const handleLocate = () => {
    map.locate({ setView: false }).on("locationfound", (e) => {
      setPos(e.latlng);
      map.flyTo(e.latlng, 18); 
    });
  };

  return (
    <>
      <button 
        onClick={handleLocate}
        className="absolute bottom-6 right-6 z-1000 bg-white dark:bg-gray-800 p-3 rounded-full shadow-lg border-2 border-blue-500 hover:scale-110 transition-transform text-2xl"
      >📍</button>
      {pos && <Marker position={pos}><Popup>You are here</Popup></Marker>}
    </>
  );
};

function App() {
  const [locations, setLocations] = useState([]);
  const [pathSegments, setPathSegments] = useState([]);
  const [customPath, setCustomPath] = useState<[number, number][]>([]);
  const [stats, setStats] = useState<{distance: number} | null>(null);
  const [startPoint, setStartPoint] = useState<any>(null);
  const [endPoint, setEndPoint] = useState<any>(null);

  const fetchData = useCallback(() => {
    axios.get('http://localhost:5000/api/points').then(res => setLocations(res.data));
    axios.get('http://localhost:5000/api/segments').then(res => setPathSegments(res.data));
  }, []);

  useEffect(() => {
    fetchData();
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      document.documentElement.classList.add('dark');
    }
  }, [fetchData]);

  return (
    <div className="w-full h-screen relative">
      <div className="absolute top-4 left-16 z-1000 bg-white dark:bg-gray-900 p-4 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 w-72">
        <h1 className="font-bold text-gray-800 dark:text-gray-100 text-lg">Campus Navigator</h1>
        
        <div className="mt-3 space-y-2">
          <select 
            onChange={(e: any) => setStartPoint(locations[e.target.value])} 
            className="w-full p-2 rounded border dark:bg-gray-800 dark:text-white"
          >
            <option value="">Select Start Point</option>
            {locations.map((loc: any, i) => (
              <option key={`start-${i}`} value={i}>{loc.name}</option>
            ))}
          </select>
          
          <select 
            onChange={(e: any) => setEndPoint(locations[e.target.value])} 
            className="w-full p-2 rounded border dark:bg-gray-800 dark:text-white"
          >
            <option value="">Select Destination</option>
            {locations.map((loc: any, i) => (
              <option key={`end-${i}`} value={i}>{loc.name}</option>
            ))}
          </select>
        </div>

        {stats && (
          <div className="mt-4 p-3 bg-blue-50 dark:bg-blue-900/30 rounded-lg border border-blue-100 dark:border-blue-800">
            <p className="text-sm font-semibold text-blue-800 dark:text-blue-300">
              📏 Distance: {stats.distance.toFixed(0)} meters
            </p>
            <p className="text-xs text-blue-600 dark:text-blue-400">
              🚶 Approx. {Math.ceil(stats.distance / 80)} min walk
            </p>
          </div>
        )}
      </div>

      <MapContainer 
        center={[23.1335, 77.5635]} 
        zoom={17}
        maxBounds={CAMPUS_BOUNDS} 
        maxBoundsViscosity={1.0}
        className="h-full w-full"
      >
        <LayersControl position="topright">
          <LayersControl.BaseLayer checked name="Light Mode">
            <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer name="Dark Mode">
            <TileLayer url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png" />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer name="Satellite View">
            <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" />
          </LayersControl.BaseLayer>
        </LayersControl>

        {locations.map((loc: any, i) => (
          <Marker key={`loc-${i}`} position={[loc.lat, loc.lng]}>
            <Popup>{loc.name}</Popup>
          </Marker>
        ))}

        {pathSegments.map((seg: any) => (
          <Polyline 
            key={`seg-${seg.id}`} 
            positions={[[seg.start_lat, seg.start_lng], [seg.end_lat, seg.end_lng]]} 
            color="#10b981" 
            weight={3} 
            opacity={0.4} 
            dashArray="5, 8" 
          />
        ))}

        {customPath.length > 0 && (
          <Polyline 
            positions={customPath} 
            color="#2563eb" 
            weight={6} 
            lineCap="round" 
          />
        )}

        <CustomRouter start={startPoint} end={endPoint} setRoute={setCustomPath} setStats={setStats} />
        <PathHelper onSave={fetchData} />
        <LocationMarker />
      </MapContainer>
    </div>
  );
}

export default App;