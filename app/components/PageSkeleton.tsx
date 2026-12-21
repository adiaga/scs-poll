import type { CSSProperties, ReactNode } from "react";

/**
 * Loading skeleton shown while the next admin page's loader runs, so a menu
 * click responds instantly. One layout per page, matching the real page.
 */
const CSS = `
@keyframes scs-shimmer { 0% { background-position: -300px 0 } 100% { background-position: 300px 0 } }
.scs-sk { background: linear-gradient(90deg, #eceef1 25%, #f6f7f8 37%, #eceef1 63%); background-size: 600px 100%; animation: scs-shimmer 1.3s infinite linear; border-radius: 6px; }
`;

const card: CSSProperties = { border: "1px solid #e1e4ea", borderRadius: 12, background: "#fff", padding: 16 };

function Bar({ w = "100%", h = 14, style }: { w?: number | string; h?: number; style?: CSSProperties }) {
  return <div className="scs-sk" style={{ width: w, height: h, ...style }} />;
}
function Box({ h, style }: { h: number; style?: CSSProperties }) {
  return <div className="scs-sk" style={{ height: h, borderRadius: 10, ...style }} />;
}
function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ ...card, ...style }}>{children}</div>;
}
const grid = (cols: string, gap = 12): CSSProperties => ({ display: "grid", gridTemplateColumns: cols, gap });
const stack: CSSProperties = { display: "flex", flexDirection: "column", gap: 14 };

function Filters({ n = 3 }: { n?: number }) {
  return (
    <Card>
      <div style={grid(`repeat(${n}, 1fr)`, 16)}>
        {Array.from({ length: n }).map((_, i) => (
          <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <Bar w={80} h={11} />
            <Box h={34} />
          </div>
        ))}
      </div>
    </Card>
  );
}

function TableSk({ cols = 6, rows = 5 }: { cols?: number; rows?: number }) {
  return (
    <Card style={{ padding: 0, overflow: "hidden" }}>
      <div style={{ ...grid(`repeat(${cols}, 1fr)`, 16), padding: "12px 16px", background: "#f6f7f8" }}>
        {Array.from({ length: cols }).map((_, i) => (
          <Bar key={i} w="60%" h={11} />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} style={{ ...grid(`repeat(${cols}, 1fr)`, 16), padding: "14px 16px", borderTop: "1px solid #eef0f3" }}>
          {Array.from({ length: cols }).map((_, i) => (
            <Bar key={i} w={i === 0 ? "80%" : "55%"} />
          ))}
        </div>
      ))}
    </Card>
  );
}

function Dashboard() {
  return (
    <div style={stack}>
      <Card>
        <Bar w={260} h={18} style={{ marginBottom: 14 }} />
        <div style={grid("1fr 1.1fr", 16)}>
          <div style={grid("repeat(3, 1fr)", 10)}>
            {[0, 1, 2].map((i) => (
              <Card key={i} style={{ padding: 12 }}>
                <Bar w={70} h={10} />
                <Bar w={60} h={24} style={{ margin: "10px 0" }} />
                <Bar h={28} />
              </Card>
            ))}
            <Card style={{ gridColumn: "1 / -1" }}>
              <Bar w={90} />
              <Bar style={{ marginTop: 10 }} />
              <Bar w="70%" style={{ marginTop: 8 }} />
            </Card>
          </div>
          <Card>
            <Bar w={120} h={11} />
            <Box h={170} style={{ marginTop: 12 }} />
          </Card>
        </div>
      </Card>
      <Card>
        <Bar w={240} h={18} style={{ marginBottom: 14 }} />
        <div style={grid("repeat(3, 1fr)", 14)}>
          {[0, 1, 2].map((i) => (
            <Card key={i}>
              <Bar w={150} />
              <Bar w={110} h={11} style={{ margin: "8px 0 14px" }} />
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <div className="scs-sk" style={{ width: 110, height: 110, borderRadius: "50%" }} />
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
                  {[0, 1, 2, 3].map((k) => (
                    <Bar key={k} />
                  ))}
                </div>
              </div>
            </Card>
          ))}
        </div>
      </Card>
      <Card>
        <Bar w={180} h={18} style={{ marginBottom: 12 }} />
        <div style={{ display: "flex", gap: 12 }}>
          {[0, 1, 2].map((i) => (
            <Box key={i} h={190} style={{ width: 340, flex: "none" }} />
          ))}
        </div>
      </Card>
    </div>
  );
}

function ListPage() {
  return (
    <div style={stack}>
      <Card>
        <div style={grid("repeat(4, 1fr)", 16)}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i}>
              <Bar w={90} h={11} />
              <Bar w={60} h={24} style={{ margin: "10px 0 6px" }} />
              <Bar w={110} h={11} />
            </div>
          ))}
        </div>
      </Card>
      <TableSk cols={6} rows={5} />
    </div>
  );
}

function Charts() {
  return (
    <div style={stack}>
      <Filters n={2} />
      <Card>
        <Bar w={180} h={18} style={{ marginBottom: 12 }} />
        <div style={{ display: "flex", gap: 12, marginBottom: 12 }}>
          <Box h={34} style={{ width: 150 }} />
          <Box h={34} style={{ width: 150 }} />
          <Box h={34} style={{ width: 190 }} />
        </div>
        <Box h={260} />
      </Card>
      <Card>
        <Bar w={120} h={18} style={{ marginBottom: 12 }} />
        <div style={grid("repeat(5, 1fr)", 10)}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Box key={i} h={72} />
          ))}
        </div>
        <div style={{ marginTop: 12 }}>
          <TableSk cols={5} rows={4} />
        </div>
      </Card>
    </div>
  );
}

function Insights() {
  return (
    <div style={{ ...stack, maxWidth: 820, margin: "0 auto" }}>
      <Filters n={2} />
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <Bar w={110} h={22} />
          <Bar w={40} h={14} />
        </div>
        <Bar w="60%" h={20} style={{ margin: "14px 0" }} />
        <div style={{ display: "flex", justifyContent: "center", margin: "18px 0" }}>
          <div className="scs-sk" style={{ width: 200, height: 200, borderRadius: "50%" }} />
        </div>
        {[0, 1, 2, 3, 4].map((i) => (
          <Bar key={i} style={{ margin: "14px 0" }} />
        ))}
      </Card>
    </div>
  );
}

function Participants() {
  return (
    <div style={{ ...stack, maxWidth: 720, margin: "0 auto" }}>
      <Card>
        <Box h={34} style={{ width: 220, marginBottom: 12 }} />
        <Box h={34} />
      </Card>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} style={{ display: "flex", gap: 10 }}>
          <div className="scs-sk" style={{ width: 38, height: 38, borderRadius: "50%", flex: "none" }} />
          <Card style={{ flex: 1 }}>
            <Bar w={160} h={16} />
            <Bar w="70%" style={{ marginTop: 16 }} />
            <Bar w="40%" style={{ marginTop: 10 }} />
          </Card>
        </div>
      ))}
    </div>
  );
}

function Table() {
  return (
    <div style={stack}>
      <Filters n={3} />
      <Card>
        <div style={{ display: "flex", gap: 10 }}>
          {[0, 1, 2].map((i) => (
            <Box key={i} h={32} style={{ width: 150 }} />
          ))}
        </div>
      </Card>
      <TableSk cols={8} rows={6} />
    </div>
  );
}

function Exports() {
  return (
    <div style={{ ...stack, maxWidth: 820, margin: "0 auto" }}>
      <Card>
        {[0, 1, 2].map((s) => (
          <div key={s} style={{ marginBottom: 20 }}>
            <Bar w={200} h={18} style={{ marginBottom: 12 }} />
            <div style={{ display: "flex", gap: 12 }}>
              <Box h={34} style={{ width: 240 }} />
              <Box h={34} style={{ width: 160 }} />
              <Box h={34} style={{ width: 120 }} />
            </div>
          </div>
        ))}
        <div style={{ display: "flex", gap: 8 }}>
          <Box h={32} style={{ width: 110 }} />
          <Box h={32} style={{ width: 110 }} />
          <Box h={32} style={{ width: 90 }} />
        </div>
      </Card>
    </div>
  );
}

function Generic() {
  return (
    <div style={stack}>
      <Card>
        <Bar w={220} h={18} />
        <Bar style={{ marginTop: 14 }} />
        <Bar w="85%" style={{ marginTop: 10 }} />
      </Card>
      <Card>
        <Box h={200} />
      </Card>
    </div>
  );
}

export function PageSkeleton({ path }: { path: string }) {
  const p = path.replace(/\/$/, "");
  let body: ReactNode;
  if (p === "/app") body = <Dashboard />;
  else if (p === "/app/quizzes") body = <ListPage />;
  else if (p === "/app/charts") body = <Charts />;
  else if (p === "/app/insights") body = <Insights />;
  else if (p === "/app/participants") body = <Participants />;
  else if (p === "/app/responses") body = <Table />;
  else if (p === "/app/exports") body = <Exports />;
  else if (/\/analytics$/.test(p)) body = <ListPage />;
  else body = <Generic />;
  return (
    <div role="status" aria-label="Loading" style={{ padding: "16px 20px", maxWidth: 1100, margin: "0 auto" }}>
      <style>{CSS}</style>
      {body}
    </div>
  );
}
