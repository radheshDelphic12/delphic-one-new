// One definition of "closed in a window", shared by the reports, their drill-downs, the dashboard tiles and the submissions list,
// so a count and the list behind it always agree.
//
// A candidate can be closed before the joining date is known (joining "pending"), so a closure is dated by its SEAT closing,
// not only by the joining date: counting joinings alone left a requirement with three closed seats showing one closure.

/**
 * Seats closed in the window: the seat closed then; a seat closed before closed_at was recorded counts on its joining date.
 * @param {{gte?: Date, lte?: Date}} range instant range for closed_at
 * @param {{gte?: Date, lte?: Date}} joinedRange calendar-date range for joined_at
 */
function seatClosedWhere(range, joinedRange) {
  return { seat_status: 'closed', OR: [{ closed_at: range }, { closed_at: null, joined_at: joinedRange }] };
}

/**
 * Closed candidates counted as closures in the window: the seat closed then, or the candidate joined then.
 * @param {{gte?: Date, lte?: Date}} range instant range for the seat's closed_at
 * @param {{gte?: Date, lte?: Date}} joinedRange calendar-date range for actual_joining_date
 */
function closureWhere(range, joinedRange) {
  return { stage: 'closed', OR: [{ seat: { closed_at: range } }, { actual_joining_date: joinedRange }] };
}

module.exports = { seatClosedWhere, closureWhere };
