import express from 'express';
import cors from 'cors';
import pkg from 'pg';
import createGraph from 'ngraph.graph';
import { aStar } from 'ngraph.path';

const { Pool } = pkg;
const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({
  user: 'postgres',
  host: 'localhost',
  database: 'map_db',
  password: 'SHIV@2006', 
  port: 5432,
});

/**
 * Helper: Calculate real-world distance in meters using Haversine formula.
 */
function getDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000; 
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/**
 * Helper to standardize coordinates for the graph.
 */
const toKey = (lat: any, lng: any): string => {
  if (lat === undefined || lng === undefined) return "0,0";
  return `${parseFloat(lat as string).toFixed(6)},${parseFloat(lng as string).toFixed(6)}`;
};

/**
 * Parse a node key back to coordinates
 */
function keyToCoords(key: string): { lat: number, lng: number } {
  const [lat, lng] = key.split(',').map(Number);
  return { lat, lng };
}

/**
 * Find the nearest graph node to a given coordinate.
 */
function findNearestNode(targetLat: number, targetLng: number, graphNodes: string[]): string | null {
  let nearest: string | null = null;
  let minDist = Infinity;

  for (const nodeKey of graphNodes) {
    const [nodeLat, nodeLng] = nodeKey.split(',').map(Number);
    const dist = getDistance(targetLat, targetLng, nodeLat, nodeLng);
    
    if (dist < minDist) {
      minDist = dist;
      nearest = nodeKey;
    }
  }

  return (minDist < 50) ? nearest : null;
}

// 1. Get Campus Landmarks
app.get('/api/points', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM locations ORDER BY id ASC');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// 2. Save Segment with JS Distance
app.post('/api/save-path', async (req, res) => {
  const { start_lat, start_lng, end_lat, end_lng } = req.body;
  const dist = getDistance(start_lat, start_lng, end_lat, end_lng);
  try {
    await pool.query(
      'INSERT INTO path_segments (start_lat, start_lng, end_lat, end_lng, distance_meters) VALUES ($1, $2, $3, $4, $5)',
      [start_lat, start_lng, end_lat, end_lng, dist]
    );
    res.status(200).json({ message: "Sidewalk segment saved!" });
  } catch (err) {
    res.status(500).json({ error: "Database Error" });
  }
});

// 3. FULLY FIXED Pathfinding Algorithm
app.get('/api/route', async (req: any, res: any) => {
  const { startLat, startLng, endLat, endLng } = req.query;

  console.log('=== PATHFINDING REQUEST ===');
  console.log('Start:', startLat, startLng);
  console.log('End:', endLat, endLng);

  try {
    const result = await pool.query('SELECT * FROM path_segments');
    const graph = createGraph();

    // Track added links to prevent duplicates
    const addedLinks = new Set<string>();

    // CRITICAL FIX: Ensure distance_meters is properly parsed and stored
    result.rows.forEach(seg => {
      const from = toKey(seg.start_lat, seg.start_lng);
      const to = toKey(seg.end_lat, seg.end_lng);
      
      // Parse distance - handle both string and number types
      let dist = parseFloat(seg.distance_meters);
      
      // If distance is invalid or 0, calculate it from coordinates
      if (isNaN(dist) || dist <= 0) {
        const fromCoords = keyToCoords(from);
        const toCoords = keyToCoords(to);
        dist = getDistance(fromCoords.lat, fromCoords.lng, toCoords.lat, toCoords.lng);
        console.warn(`⚠️ Calculated missing distance for ${from} -> ${to}: ${dist.toFixed(2)}m`);
      }
      
      // Create unique link identifiers
      const linkKey1 = `${from}->${to}`;
      const linkKey2 = `${to}->${from}`;
      
      // Only add if not already added
      if (!addedLinks.has(linkKey1)) {
        graph.addLink(from, to, { weight: dist });
        addedLinks.add(linkKey1);
      }
      
      if (!addedLinks.has(linkKey2)) {
        graph.addLink(to, from, { weight: dist });
        addedLinks.add(linkKey2);
      }
    });

    console.log('Graph loaded with', graph.getNodesCount(), 'nodes and', graph.getLinksCount(), 'links');

    // Get all node keys
    const allNodeKeys: string[] = [];
    graph.forEachNode(node => {
      allNodeKeys.push(node.id as string);
    });

    // Snap to nearest nodes
    const startKey = toKey(startLat, startLng);
    const endKey = toKey(endLat, endLng);

    let actualStartKey = graph.getNode(startKey) ? startKey : findNearestNode(parseFloat(startLat), parseFloat(startLng), allNodeKeys);
    let actualEndKey = graph.getNode(endKey) ? endKey : findNearestNode(parseFloat(endLat), parseFloat(endLng), allNodeKeys);

    console.log('Snapped start:', actualStartKey);
    console.log('Snapped end:', actualEndKey);

    if (!actualStartKey || !actualEndKey) {
      return res.status(404).json({ 
        error: "No sidewalk connection found near these locations." 
      });
    }

    // A* with proper heuristic and distance function
    const endCoords = keyToCoords(actualEndKey);
    
    const pathFinder = aStar(graph, {
      // CRITICAL: Use 'weight' not 'dist'
      distance(fromNode, toNode, link) { 
        const weight = link.data?.weight;
        if (!weight || weight <= 0) {
          console.error('Invalid link weight:', link.data);
          return 1; // Fallback
        }
        return weight;
      },
      heuristic(fromNode, toNode) {
        const fromCoords = keyToCoords(fromNode.id as string);
        const toCoords = keyToCoords(toNode.id as string);
        const h = getDistance(fromCoords.lat, fromCoords.lng, toCoords.lat, toCoords.lng);
        return h * 1.2; // Multiply by 1.2 to strongly prefer direct paths
      }
    });

    const foundPath = pathFinder.find(actualStartKey, actualEndKey);
    
    if (!foundPath || foundPath.length === 0) {
      console.error('❌ No path found');
      return res.status(404).json({ error: "No path found between these buildings" });
    }

    console.log('✅ Path found with', foundPath.length, 'waypoints');

    // Calculate total distance properly
    let totalDist = 0;
    for (let i = 1; i < foundPath.length; i++) {
      const prevNode = foundPath[i - 1];
      const currNode = foundPath[i];
      
      const link = graph.getLink(prevNode.id, currNode.id);
      if (link && link.data?.weight) {
        totalDist += link.data.weight;
      } else {
        // Fallback: calculate distance from coordinates
        const prevCoords = keyToCoords(prevNode.id as string);
        const currCoords = keyToCoords(currNode.id as string);
        const segDist = getDistance(prevCoords.lat, prevCoords.lng, currCoords.lat, currCoords.lng);
        totalDist += segDist;
        console.warn('⚠️ Missing link data, calculated distance:', segDist);
      }
    }

    console.log('Total distance:', Math.round(totalDist), 'meters');

    // Debug: Show path waypoints
    console.log('Path waypoints:');
    foundPath.slice(0, 5).forEach((node, idx) => {
      const coords = keyToCoords(node.id as string);
      console.log(`  ${idx}: (${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)})`);
    });
    if (foundPath.length > 5) {
      console.log(`  ... ${foundPath.length - 5} more waypoints`);
    }

    // Prepare coordinates
    const coords = foundPath.reverse().map(node => {
      const [lat, lng] = node.id.toString().split(',').map(Number);
      return [lat, lng];
    });

    res.json({ 
      path: coords, 
      totalDistance: Math.round(totalDist) 
    });

  } catch (err) {
    console.error('❌ Routing error:', err);
    res.status(500).json({ error: "Routing Error" });
  }
});

app.listen(5000, () => console.log('🚀 Server ready at http://localhost:5000'));