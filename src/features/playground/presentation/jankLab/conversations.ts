// Rows for the mock messages app inside the Jank Lab's phone.
export interface Conversation {
  name: string
  preview: string
  time: string
  unread: number
  color: string
}

export const conversations: Conversation[] = [
  { name: 'Priya', preview: 'The feed stutters when the images load', time: '9:41', unread: 2, color: '#f97316' },
  { name: 'Build team', preview: 'Release build is green, shipping at 6', time: '9:38', unread: 5, color: '#0ea5e9' },
  { name: 'Arjun', preview: 'Did you profile it on the old Android?', time: '9:30', unread: 0, color: '#8b5cf6' },
  { name: 'Mom', preview: 'Call me when you are free', time: '9:12', unread: 1, color: '#ec4899' },
  { name: 'Divya', preview: 'Moved the JSON parsing off the main thread', time: '8:55', unread: 0, color: '#10b981' },
  { name: 'Design review', preview: 'New list cells look great on small phones', time: '8:40', unread: 0, color: '#f59e0b' },
  { name: 'Karthik', preview: '60 fps on the Pixel, 42 on the budget phone', time: '8:21', unread: 3, color: '#ef4444' },
  { name: 'Meena', preview: 'Lunch at 1?', time: '8:05', unread: 0, color: '#14b8a6' },
  { name: 'Rahul', preview: 'Hot reload kept the state, nice', time: 'Yesterday', unread: 0, color: '#6366f1' },
  { name: 'Android guild', preview: 'Slides for the performance talk are up', time: 'Yesterday', unread: 0, color: '#22c55e' },
  { name: 'Sanjay', preview: 'Can you look at the scroll jank on search?', time: 'Yesterday', unread: 1, color: '#0891b2' },
  { name: 'Anitha', preview: 'Shipped the image cache fix', time: 'Mon', unread: 0, color: '#d946ef' },
  { name: 'QA', preview: 'Found a dropped frame on the checkout screen', time: 'Mon', unread: 0, color: '#64748b' },
  { name: 'Vikram', preview: 'Raster thread was fine, UI thread was busy', time: 'Sun', unread: 0, color: '#ea580c' },
]

export const initials = (name: string) =>
  name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
