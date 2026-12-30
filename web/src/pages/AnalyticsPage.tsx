import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Tooltip,
  Legend,
} from "chart.js";
import { Bar, Doughnut, Line } from "react-chartjs-2";
import { DashChrome } from "../components/DashChrome";
import "./dashboard.css";

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, ArcElement, Tooltip, Legend);
ChartJS.defaults.color = "rgba(255,255,255,0.72)";
ChartJS.defaults.borderColor = "rgba(255,255,255,0.08)";

const DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const HOURS = Array.from({ length: 24 }, (_, hour) => `${hour.toString().padStart(2, "0")}:00`);
const HOUR_OK = [3, 2, 1, 1, 2, 4, 8, 14, 18, 15, 12, 11, 13, 14, 12, 10, 15, 19, 16, 12, 9, 7, 5, 4];
const HOUR_DENY = [1, 1, 1, 1, 1, 2, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 3, 3, 2, 2, 1];
const WEEK = [42, 51, 47, 63, 58, 39, 34];
const HEAT = DAYS.map((_, day) => HOURS.map((_, hour) => ((day * 3 + hour * 5) % 9) + (hour > 7 && hour < 20 ? 3 : 1)));

const KPI = [
  { label: "Событий сегодня", value: "286", sub: "до лимита записей за день из API", tone: "accent" },
  { label: "Событий за 7 дней", value: "334", sub: "по дням (сумма дневных выборок)", tone: "green" },
  { label: "Записей справочников", value: "1 248", sub: "активные строки по разделам API", tone: "orange" },
  { label: "Ночью 22–06", value: "41", sub: "событий за неделю по времени записи", tone: "purple" },
  { label: "Камер в конфигурации", value: "18", sub: "cameras.json / store", tone: "accent" },
  { label: "Отказов в проезде", value: "11", sub: "за 7 дней в загруженных данных", tone: "red" },
];

const RECENT = [
  { dt: "26.12.26 10:18", event: "Проезд разрешён", source: "Шлагбаум 1", duration: "4 с" },
  { dt: "26.12.26 09:47", event: "Открытие ворот", source: "Домофон", duration: "7 с" },
  { dt: "26.12.26 09:12", event: "Отказ в проезде", source: "Шлагбаум 2", duration: "2 с" },
  { dt: "26.12.26 08:41", event: "Камера offline", source: "Камеры", duration: "—" },
  { dt: "26.12.26 07:58", event: "Проезд разрешён", source: "Шлагбаум 1", duration: "5 с" },
];

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { labels: { color: "rgba(255,255,255,0.72)" } } },
  scales: {
    x: { ticks: { color: "rgba(255,255,255,0.55)", maxRotation: 0 }, grid: { color: "rgba(255,255,255,0.06)" } },
    y: { ticks: { color: "rgba(255,255,255,0.55)" }, grid: { color: "rgba(255,255,255,0.06)" } },
  },
};

export function AnalyticsPage() {
  return (
    <div className="dash">
      <DashChrome kicker="Сводка" title="Аналитика" />
      <div className="kpiRow kpiRow--analytics">
        {KPI.map((item) => (
          <div key={item.label} className={`panelCard kpiCard kpiCard--${item.tone}`}>
            <span className="muted">{item.label}</span>
            <strong>{item.value}</strong>
            <span className="muted">{item.sub}</span>
          </div>
        ))}
      </div>
      <div className="charts">
        <div className="panelCard">
          <div className="cardHead">События по часам (сегодня)</div>
          <div className="chartWrap">
            <Bar
              options={{
                ...chartOptions,
                scales: {
                  ...chartOptions.scales,
                  x: { ...chartOptions.scales.x, stacked: true },
                  y: { ...chartOptions.scales.y, stacked: true, beginAtZero: true },
                },
              }}
              data={{
                labels: HOURS,
                datasets: [
                  { label: "Разрешено", data: HOUR_OK, backgroundColor: "rgba(20,184,166,0.78)", borderRadius: 4 },
                  { label: "Отказ", data: HOUR_DENY, backgroundColor: "rgba(255,77,77,0.72)", borderRadius: 4 },
                ],
              }}
            />
          </div>
        </div>
        <div className="panelCard">
          <div className="cardHead">Справочники и камеры (количество записей)</div>
          <div className="chartWrap chartWrap--round">
            <Doughnut
              data={{
                labels: ["Партнёры", "Контакты", "Регионы", "Камеры", "Типы"],
                datasets: [{ data: [412, 368, 94, 18, 56], backgroundColor: ["#14b8a6", "#38bdf8", "#ff6b35", "#c4b5fd", "#fbbf24"], borderWidth: 0 }],
              }}
            />
          </div>
        </div>
      </div>
      <div className="panelCard">
        <div className="cardHead">Динамика событий за 7 дней</div>
        <div className="chartWrap chartWrap--line">
          <Line
            options={chartOptions}
            data={{
              labels: DAYS,
              datasets: [
                {
                  label: "События",
                  data: WEEK,
                  borderColor: "#14b8a6",
                  backgroundColor: "rgba(20,184,166,0.16)",
                  fill: true,
                  tension: 0.3,
                },
              ],
            }}
          />
        </div>
      </div>
      <div className="panelCard">
        <div className="cardHead">Тепловая карта событий (день недели × час, за 7 дней)</div>
        <div className="heat">
          <span />
          {HOURS.map((hour) => (
            <span key={hour}>{hour.slice(0, 2)}</span>
          ))}
          {HEAT.map((row, day) => (
            <div key={DAYS[day]} style={{ display: "contents" }}>
              <span>{DAYS[day]}</span>
              {row.map((value, hour) => (
                <i
                  key={`${day}-${hour}`}
                  title={`${DAYS[day]} ${HOURS[hour]} — событий: ${value}`}
                  style={{ background: value === 0 ? "rgba(15,23,42,0.55)" : `rgba(45,212,191,${0.12 + (value / 12) * 0.78})` }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="panelCard">
        <div className="cardHead">Последние события из API</div>
        <table className="table">
          <thead>
            <tr>
              <th>Дата / время</th>
              <th>Событие</th>
              <th>Источник</th>
              <th>Длительность</th>
            </tr>
          </thead>
          <tbody>
            {RECENT.map((row) => (
              <tr key={row.dt}>
                <td>{row.dt}</td>
                <td>{row.event}</td>
                <td>{row.source}</td>
                <td>{row.duration}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
