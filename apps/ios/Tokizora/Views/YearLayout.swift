import TokizoraCoreKit

/// What the Year view works out itself: the weeks of a month and where the bars of the core fall in them.
enum YearLayout {
    /// The days of `month` (`YYYY-MM`) by week, `nil` outside the month.
    static func weeks(of month: String, weekStart: WeekStart) -> [[String?]] {
        let first = month + "-01"
        let next = CivilTime.month(first, adding: 1)
        let count = CivilTime.days(from: first, to: next)
        var day = CivilTime.weekStart(first, startingOn: weekStart)
        var weeks: [[String?]] = []
        while day < next {
            weeks.append((0..<7).map { offset in
                let date = CivilTime.addDays(day, offset)
                return date >= first && date < next ? date : nil
            })
            day = CivilTime.addDays(day, 7)
        }
        return count > 0 ? weeks : []
    }

    /// A bar in one week: columns `from...to`, in its lane.
    struct Segment: Equatable {
        var bar: YearPlan.Bar
        var lane: Int
        var from: Int
        var to: Int
    }

    /// The bars that touch a week, two lanes at most; `hidden` counts the others.
    static func segments(of bars: [YearPlan.Bar], in week: [String?]) -> (shown: [Segment], hidden: Int) {
        guard let first = week.firstIndex(where: { $0 != nil }), let last = week.lastIndex(where: { $0 != nil }),
              let start = week[first], let end = week[last] else { return ([], 0) }
        var shown: [Segment] = []
        var hidden = 0
        for bar in bars where bar.startDate <= end && bar.endDate >= start {
            if bar.lane >= 2 { hidden += 1; continue }
            let from = week.firstIndex { $0 != nil && $0! >= bar.startDate } ?? first
            let to = week.lastIndex { $0 != nil && $0! <= bar.endDate } ?? last
            shown.append(Segment(bar: bar, lane: bar.lane, from: from, to: to))
        }
        return (shown, hidden)
    }

    /// Marks of a month, first `limit` and how many more.
    static func marks(_ marks: [YearPlan.Mark], in month: String, limit: Int = 3) -> (shown: [YearPlan.Mark], more: Int) {
        let all = marks.filter { $0.date.hasPrefix(month) }.sorted { ($0.date, $0.title) < ($1.date, $1.title) }
        return (Array(all.prefix(limit)), max(all.count - limit, 0))
    }
}
