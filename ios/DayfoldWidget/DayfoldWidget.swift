import SwiftUI
import WidgetKit

// MARK: - Built-in Supabase Sync Configuration

private enum DayfoldCloud {
  static let endpoint = "https://uczqsciilmygjsootvai.supabase.co"
  static let apiKey = "sb_publishable_VuOWh55g81vG4yqmIZmB3g_3SRt46Bv"
  static let workspaceId = "default"
  static let table = "dayfold_sync_workspaces"
  static let cacheKey = "dayfold.widget.cachedSnapshot.v1"
}

// MARK: - Remote Payload Models

private struct SupabaseRow: Decodable {
  let payload: SyncPayload?
  let updated_at: String?
}

private struct SyncPayload: Decodable {
  let projects: [SyncProject]?
  let issues: [SyncIssue]?
  let workLogs: [SyncWorkLog]?
}

private struct SyncProject: Decodable {
  let id: String
  let name: String
  let colorIndex: Int?
  let colorHex: String?
  let deletedAt: String?
}

private struct SyncIssue: Decodable {
  let id: String
  let identifier: String
  let title: String
  let projectId: String
  let status: String
  let priority: Int?
  let deletedAt: String?
}

private struct SyncWorkLog: Decodable {
  let id: String
  let issueId: String
  let projectId: String
  let workDate: String
  let durationMinutes: Int
  let activity: String
  let workType: String
  let deletedAt: String?
}

// MARK: - Widget View Model & Cache

struct WidgetSegment: Codable, Hashable {
  let minutes: Int
  let colorHex: String
}

struct WidgetTaskItem: Codable, Hashable, Identifiable {
  let id: String
  let identifier: String
  let title: String
  let colorHex: String
  let hoursText: String
}

struct DayfoldWidgetSnapshot: Codable {
  let dateIso: String
  let todayMinutes: Int
  let targetMinutes: Int
  let segments: [WidgetSegment]
  let activeTasks: [WidgetTaskItem]
  let syncedAt: Date

  static let placeholder = DayfoldWidgetSnapshot(
    dateIso: Self.localTodayIso(),
    todayMinutes: 330,
    targetMinutes: 480,
    segments: [
      WidgetSegment(minutes: 210, colorHex: "#676fdd"),
      WidgetSegment(minutes: 90, colorHex: "#2ca58d"),
      WidgetSegment(minutes: 30, colorHex: "#d99243"),
    ],
    activeTasks: [
      WidgetTaskItem(id: "1", identifier: "PAY-42", title: "修复支付后订单状态不刷新", colorHex: "#676fdd", hoursText: "3.5 h"),
      WidgetTaskItem(id: "2", identifier: "ACC-18", title: "接入新设备登录验证", colorHex: "#2ca58d", hoursText: "1.5 h"),
      WidgetTaskItem(id: "3", identifier: "FIN-09", title: "对账单支持按结算日期筛选", colorHex: "#d99243", hoursText: "0.5 h"),
    ],
    syncedAt: Date()
  )

  static func localTodayIso(_ date: Date = Date()) -> String {
    let cal = Calendar.current
    let comps = cal.dateComponents([.year, .month, .day], from: date)
    let y = comps.year ?? 2026
    let m = comps.month ?? 1
    let d = comps.day ?? 1
    return String(format: "%04d-%02d-%02d", y, m, d)
  }

  static func loadCached() -> DayfoldWidgetSnapshot? {
    guard let data = UserDefaults.standard.data(forKey: DayfoldCloud.cacheKey) else {
      return nil
    }
    return try? JSONDecoder().decode(DayfoldWidgetSnapshot.self, from: data)
  }

  func saveToCache() {
    if let data = try? JSONEncoder().encode(self) {
      UserDefaults.standard.set(data, forKey: DayfoldCloud.cacheKey)
    }
  }
}

private let fallbackPaletteHex = ["#676fdd", "#2ca58d", "#d99243", "#d46a84"]

private func resolveColorHex(hex: String?, index: Int?) -> String {
  if let raw = hex?.trimmingCharacters(in: .whitespacesAndNewlines),
     raw.hasPrefix("#"), raw.count == 7 {
    return raw
  }
  let slot = max(0, (index ?? 0)) % fallbackPaletteHex.count
  return fallbackPaletteHex[slot]
}

private func formatHours(_ minutes: Int) -> String {
  let hrs = Double(minutes) / 60.0
  if minutes % 60 == 0 {
    return "\(minutes / 60) h"
  }
  if (minutes * 10) % 60 == 0 {
    return String(format: "%.1f h", hrs)
  }
  return String(format: "%.2f h", hrs)
}

private func formatHoursNumber(_ minutes: Int) -> String {
  let hrs = Double(minutes) / 60.0
  if minutes % 60 == 0 {
    return "\(minutes / 60)"
  }
  if (minutes * 10) % 60 == 0 {
    return String(format: "%.1f", hrs)
  }
  return String(format: "%.2f", hrs)
}

private func isZhLocale() -> Bool {
  Locale.preferredLanguages.first?.lowercased().hasPrefix("zh") ?? false
}

// MARK: - Network Fetcher

private func fetchRemoteSnapshot(completion: @escaping (DayfoldWidgetSnapshot?) -> Void) {
  let encodedWs = DayfoldCloud.workspaceId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "default"
  let urlStr = "\(DayfoldCloud.endpoint)/rest/v1/\(DayfoldCloud.table)?workspace_id=eq.\(encodedWs)&select=payload,updated_at&limit=1"
  guard let url = URL(string: urlStr) else {
    completion(nil)
    return
  }

  var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
  req.httpMethod = "GET"
  req.setValue("application/json", forHTTPHeaderField: "Accept")
  req.setValue(DayfoldCloud.apiKey, forHTTPHeaderField: "apikey")
  req.setValue("Bearer \(DayfoldCloud.apiKey)", forHTTPHeaderField: "Authorization")

  URLSession.shared.dataTask(with: req) { data, response, _ in
    guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
          let data = data,
          let rows = try? JSONDecoder().decode([SupabaseRow].self, from: data),
          let payload = rows.first?.payload else {
      completion(nil)
      return
    }

    let today = DayfoldWidgetSnapshot.localTodayIso()
    let activeProjects = (payload.projects ?? []).filter { $0.deletedAt == nil }
    let projectById = Dictionary(uniqueKeysWithValues: activeProjects.map { ($0.id, $0) })

    let todayLogs = (payload.workLogs ?? []).filter {
      $0.deletedAt == nil && $0.workDate == today
    }

    let totalMinutes = todayLogs.reduce(0) { $0 + $1.durationMinutes }
    let segments: [WidgetSegment] = todayLogs.reversed().map { log in
      let isLeave = log.issueId == "__leave__" || log.workType.contains("休假")
      if isLeave {
        return WidgetSegment(minutes: log.durationMinutes, colorHex: "#d99243")
      }
      let proj = projectById[log.projectId]
      return WidgetSegment(
        minutes: log.durationMinutes,
        colorHex: resolveColorHex(hex: proj?.colorHex, index: proj?.colorIndex)
      )
    }

    let activeIssues = (payload.issues ?? []).filter { $0.deletedAt == nil }
    let issueById = Dictionary(uniqueKeysWithValues: activeIssues.map { ($0.id, $0) })

    var items: [WidgetTaskItem] = []
    if !todayLogs.isEmpty {
      for log in todayLogs.prefix(3) {
        let isLeave = log.issueId == "__leave__" || log.workType.contains("休假")
        let proj = projectById[log.projectId]
        let ident = isLeave ? (isZhLocale() ? "请假" : "Leave") : (issueById[log.issueId]?.identifier ?? "TASK")
        let hex = isLeave ? "#d99243" : resolveColorHex(hex: proj?.colorHex, index: proj?.colorIndex)
        items.append(WidgetTaskItem(
          id: log.id,
          identifier: ident,
          title: log.activity,
          colorHex: hex,
          hoursText: formatHours(log.durationMinutes)
        ))
      }
    } else {
      let inProgress = activeIssues.filter { $0.status == "in_progress" }
      let fallback = inProgress.isEmpty ? activeIssues.filter { $0.status == "todo" } : inProgress
      for issue in fallback.prefix(3) {
        let proj = projectById[issue.projectId]
        items.append(WidgetTaskItem(
          id: issue.id,
          identifier: issue.identifier,
          title: issue.title,
          colorHex: resolveColorHex(hex: proj?.colorHex, index: proj?.colorIndex),
          hoursText: ""
        ))
      }
    }

    let snap = DayfoldWidgetSnapshot(
      dateIso: today,
      todayMinutes: totalMinutes,
      targetMinutes: 480,
      segments: segments,
      activeTasks: items,
      syncedAt: Date()
    )
    snap.saveToCache()
    completion(snap)
  }.resume()
}

// MARK: - Timeline Entry & Provider

struct DayfoldEntry: TimelineEntry {
  let date: Date
  let snapshot: DayfoldWidgetSnapshot
}

struct DayfoldProvider: TimelineProvider {
  func placeholder(in context: Context) -> DayfoldEntry {
    DayfoldEntry(date: Date(), snapshot: .placeholder)
  }

  func getSnapshot(in context: Context, completion: @escaping (DayfoldEntry) -> Void) {
    if context.isPreview {
      completion(DayfoldEntry(date: Date(), snapshot: .placeholder))
      return
    }
    if let cached = DayfoldWidgetSnapshot.loadCached() {
      completion(DayfoldEntry(date: Date(), snapshot: cached))
      return
    }
    fetchRemoteSnapshot { snap in
      completion(DayfoldEntry(date: Date(), snapshot: snap ?? .placeholder))
    }
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<DayfoldEntry>) -> Void) {
    let fallback = DayfoldWidgetSnapshot.loadCached() ?? .placeholder
    fetchRemoteSnapshot { fetched in
      let snap = fetched ?? fallback
      let now = Date()
      let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: now)
        ?? now.addingTimeInterval(900)
      let timeline = Timeline(
        entries: [DayfoldEntry(date: now, snapshot: snap)],
        policy: .after(nextRefresh)
      )
      completion(timeline)
    }
  }
}

// MARK: - Color Helper

private extension Color {
  init(hex: String) {
    let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
    var int: UInt64 = 0
    Scanner(string: cleaned).scanHexInt64(&int)
    let r = Double((int >> 16) & 0xFF) / 255.0
    let g = Double((int >> 8) & 0xFF) / 255.0
    let b = Double(int & 0xFF) / 255.0
    self.init(red: r, green: g, blue: b)
  }
}

// MARK: - Segmented Ticks Bar

private struct WidgetTicksBar: View {
  let segments: [WidgetSegment]
  let totalMinutes: Int
  let tickCount: Int

  var body: some View {
    let scale = Double(max(totalMinutes, 480))
    let step = scale / Double(tickCount)
    var spans: [(end: Double, hex: String)] = []
    var cursor = 0.0
    for seg in segments {
      cursor += Double(seg.minutes)
      spans.append((cursor, seg.colorHex))
    }

    return HStack(spacing: 2.5) {
      ForEach(0..<tickCount, id: \.self) { idx in
        let mid = (Double(idx) + 0.5) * step
        let matched = spans.first(where: { $0.end >= mid })
        RoundedRectangle(cornerRadius: 2, style: .continuous)
          .fill(matched.map { Color(hex: $0.hex) } ?? Color.primary.opacity(0.12))
      }
    }
    .frame(height: 16)
  }
}

// MARK: - Widget Views

private struct DayfoldBrandBadge: View {
  var body: some View {
    HStack(spacing: 5) {
      RoundedRectangle(cornerRadius: 4, style: .continuous)
        .fill(Color(hex: "#676fdd"))
        .frame(width: 14, height: 14)
        .overlay(
          Image(systemName: "clock.fill")
            .font(.system(size: 8, weight: .bold))
            .foregroundStyle(.white)
        )
      Text("Dayfold")
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(.secondary)
    }
  }
}

struct DayfoldWidgetEntryView: View {
  @Environment(\.widgetFamily) private var family
  let entry: DayfoldEntry

  private var remainingText: String {
    let mins = entry.snapshot.todayMinutes
    let zh = isZhLocale()
    if mins > 480 {
      return zh ? "超出 \(formatHours(mins - 480))" : "\(formatHours(mins - 480)) over"
    }
    if mins == 480 {
      return zh ? "已满 8 h" : "8 h met"
    }
    return zh ? "还差 \(formatHours(480 - mins))" : "\(formatHours(480 - mins)) left"
  }

  private var remainingColor: Color {
    let mins = entry.snapshot.todayMinutes
    if mins > 480 { return Color(hex: "#d99243") }
    if mins == 480 { return Color(hex: "#2ca58d") }
    return .secondary
  }

  private var shortDateLabel: String {
    let fmt = DateFormatter()
    fmt.locale = Locale.current
    fmt.dateFormat = isZhLocale() ? "M月d日 EEE" : "MMM d · EEE"
    return fmt.string(from: entry.date)
  }

  var body: some View {
    switch family {
    case .systemSmall:
      smallView
    case .systemMedium:
      mediumView
    case .accessoryRectangular:
      lockScreenView
    default:
      smallView
    }
  }

  private var smallView: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        DayfoldBrandBadge()
        Spacer()
      }

      Text(shortDateLabel)
        .font(.system(size: 11, weight: .medium))
        .foregroundStyle(.secondary)

      HStack(alignment: .firstTextBaseline, spacing: 3) {
        Text(formatHoursNumber(entry.snapshot.todayMinutes))
          .font(.system(size: 28, weight: .bold, design: .rounded))
          .monospacedDigit()
          .foregroundStyle(.primary)
        Text("/ 8 h")
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(.secondary)
      }

      WidgetTicksBar(
        segments: entry.snapshot.segments,
        totalMinutes: entry.snapshot.todayMinutes,
        tickCount: 16
      )

      HStack {
        Text(remainingText)
          .font(.system(size: 11, weight: .medium))
          .foregroundStyle(remainingColor)
        Spacer()
        Image(systemName: "plus.circle.fill")
          .font(.system(size: 14))
          .foregroundStyle(Color(hex: "#676fdd"))
      }
    }
    .padding(14)
    .widgetURL(URL(string: "dayfold://log"))
  }

  private var mediumView: some View {
    HStack(spacing: 14) {
      // Left: Today's hours & quick log CTA
      VStack(alignment: .leading, spacing: 8) {
        DayfoldBrandBadge()

        Text(shortDateLabel)
          .font(.system(size: 11, weight: .medium))
          .foregroundStyle(.secondary)

        HStack(alignment: .firstTextBaseline, spacing: 3) {
          Text(formatHoursNumber(entry.snapshot.todayMinutes))
            .font(.system(size: 26, weight: .bold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(.primary)
          Text("/ 8 h")
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(.secondary)
        }

        WidgetTicksBar(
          segments: entry.snapshot.segments,
          totalMinutes: entry.snapshot.todayMinutes,
          tickCount: 16
        )

        Spacer(minLength: 0)

        Link(destination: URL(string: "dayfold://log")!) {
          HStack(spacing: 4) {
            Image(systemName: "plus")
              .font(.system(size: 10, weight: .bold))
            Text(isZhLocale() ? "记录进展" : "Log progress")
              .font(.system(size: 11, weight: .semibold))
          }
          .foregroundStyle(.white)
          .padding(.horizontal, 10)
          .padding(.vertical, 5)
          .background(Color(hex: "#676fdd"), in: Capsule())
        }
      }
      .frame(maxWidth: 132, alignment: .leading)

      Divider()
        .opacity(0.35)

      // Right: Today's logs or active tasks
      VStack(alignment: .leading, spacing: 7) {
        HStack {
          Text(
            entry.snapshot.todayMinutes > 0
              ? (isZhLocale() ? "今日记录" : "Today's logs")
              : (isZhLocale() ? "进行中" : "In progress")
          )
          .font(.system(size: 11, weight: .semibold))
          .foregroundStyle(.secondary)
          Spacer()
          Text(remainingText)
            .font(.system(size: 10, weight: .medium))
            .foregroundStyle(remainingColor)
        }

        if entry.snapshot.activeTasks.isEmpty {
          Spacer()
          Text(isZhLocale() ? "点击左侧记录今日进展" : "Tap to log today's hours")
            .font(.system(size: 12))
            .foregroundStyle(.secondary)
          Spacer()
        } else {
          ForEach(entry.snapshot.activeTasks.prefix(3)) { item in
            HStack(spacing: 6) {
              Circle()
                .fill(Color(hex: item.colorHex))
                .frame(width: 6, height: 6)
              VStack(alignment: .leading, spacing: 1) {
                Text(item.title)
                  .font(.system(size: 12, weight: .medium))
                  .lineLimit(1)
                  .foregroundStyle(.primary)
                Text(item.identifier)
                  .font(.system(size: 10, design: .monospaced))
                  .foregroundStyle(.secondary)
              }
              Spacer(minLength: 4)
              if !item.hoursText.isEmpty {
                Text(item.hoursText)
                  .font(.system(size: 11, weight: .medium))
                  .monospacedDigit()
                  .foregroundStyle(.secondary)
              }
            }
          }
          Spacer(minLength: 0)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(14)
    .widgetURL(URL(string: "dayfold://log"))
  }

  private var lockScreenView: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack {
        Text("Dayfold")
          .font(.system(size: 11, weight: .semibold))
        Spacer()
        Text("\(formatHoursNumber(entry.snapshot.todayMinutes)) / 8 h")
          .font(.system(size: 11, weight: .bold))
          .monospacedDigit()
      }
      ProgressView(
        value: min(Double(entry.snapshot.todayMinutes), 480.0),
        total: 480.0
      )
      Text(remainingText)
        .font(.system(size: 10))
        .foregroundStyle(.secondary)
    }
    .widgetURL(URL(string: "dayfold://log"))
  }
}

// MARK: - Widget Definition

struct DayfoldHoursWidget: Widget {
  let kind: String = "DayfoldHoursWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DayfoldProvider()) { entry in
      if #available(iOS 17.0, *) {
        DayfoldWidgetEntryView(entry: entry)
          .containerBackground(.fill.tertiary, for: .widget)
      } else {
        DayfoldWidgetEntryView(entry: entry)
          .background(Color(.systemBackground))
      }
    }
    .configurationDisplayName(isZhLocale() ? "今日工时" : "Today's Hours")
    .description(
      isZhLocale()
        ? "查看当日实际工时进度、工作记录并一键记录进展。"
        : "Track today's actual hours and jump straight into logging progress."
    )
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    .contentMarginsDisabled()
  }
}

@main
struct DayfoldWidgetBundle: WidgetBundle {
  var body: some Widget {
    DayfoldHoursWidget()
  }
}
