/** The demo's everyday data: a week of calendar, an inbox, a budget sheet, some files and notes. Made up. */
import type { LifeFixture } from "./life.ts";

export const LIFE_DEMO: LifeFixture = {
  "calendar": {
    "event": {
      "ev-standup": {
        "summary": "Team standup",
        "start": "2026-12-07T09:00:00+01:00",
        "end": "2026-12-07T09:15:00+01:00",
        "location": "Zoom",
        "description": "",
        "attendees": [
          "ada@example.com",
          "tobi@example.com"
        ],
        "status": "confirmed"
      },
      "ev-dentist": {
        "summary": "Dentist",
        "start": "2026-12-08T15:00:00+01:00",
        "end": "2026-12-08T16:00:00+01:00",
        "location": "Smile Clinic, Yaba",
        "description": "Check-up",
        "attendees": [],
        "status": "confirmed"
      },
      "ev-1on1": {
        "summary": "1:1 with Ada",
        "start": "2026-12-08T11:00:00+01:00",
        "end": "2026-12-08T11:30:00+01:00",
        "location": "Room 2",
        "description": "",
        "attendees": [
          "ada@example.com"
        ],
        "status": "confirmed"
      },
      "ev-gym": {
        "summary": "Gym",
        "start": "2026-12-09T18:00:00+01:00",
        "end": "2026-12-09T19:00:00+01:00",
        "location": "",
        "description": "",
        "attendees": [],
        "status": "confirmed"
      },
      "ev-demo": {
        "summary": "Builder Challenge demo dry run",
        "start": "2026-12-10T14:00:00+01:00",
        "end": "2026-12-10T15:00:00+01:00",
        "location": "Zoom",
        "description": "Walk through the video script",
        "attendees": [
          "tobi@example.com"
        ],
        "status": "confirmed"
      },
      "ev-dinner": {
        "summary": "Dinner with family",
        "start": "2026-12-11T19:00:00+01:00",
        "end": "2026-12-11T21:00:00+01:00",
        "location": "Home",
        "description": "",
        "attendees": [],
        "status": "confirmed"
      }
    }
  },
  "mail": {
    "thread": {
      "th-landlord": {
        "subject": "Rent receipt for December",
        "from": "landlord@example.com",
        "snippet": "Please find attached the receipt...",
        "date": "2026-12-03",
        "labels": [
          "INBOX",
          "UNREAD"
        ],
        "trashed": false
      },
      "th-newsletter1": {
        "subject": "This week in AI agents",
        "from": "news@example.com",
        "snippet": "Ten links you missed...",
        "date": "2026-12-04",
        "labels": [
          "INBOX",
          "UNREAD"
        ],
        "trashed": false
      },
      "th-newsletter2": {
        "subject": "Weekend deals: 40% off",
        "from": "deals@example.com",
        "snippet": "Only until Sunday...",
        "date": "2026-12-04",
        "labels": [
          "INBOX",
          "UNREAD"
        ],
        "trashed": false
      },
      "th-ada": {
        "subject": "Can we move our 1:1?",
        "from": "ada@example.com",
        "snippet": "Tuesday is packed for me, could we do Wednesday?",
        "date": "2026-12-05",
        "labels": [
          "INBOX",
          "UNREAD",
          "IMPORTANT"
        ],
        "trashed": false
      },
      "th-bank": {
        "subject": "Your statement is ready",
        "from": "alerts@bank.example.com",
        "snippet": "Your November statement...",
        "date": "2026-12-02",
        "labels": [
          "INBOX"
        ],
        "trashed": false
      },
      "th-judges": {
        "subject": "Builder Challenge: submission checklist",
        "from": "challenge@example.com",
        "snippet": "Submissions close Dec 11...",
        "date": "2026-12-01",
        "labels": [
          "INBOX",
          "STARRED"
        ],
        "trashed": false
      }
    },
    "draft": {}
  },
  "sheets": {
    "range": {
      "Budget!A1:C6": {
        "values": [
          [
            "Item",
            "Planned",
            "Spent"
          ],
          [
            "Rent",
            350000,
            350000
          ],
          [
            "Food",
            120000,
            96500
          ],
          [
            "Transport",
            40000,
            51200
          ],
          [
            "Internet",
            25000,
            25000
          ],
          [
            "Savings",
            100000,
            0
          ]
        ]
      }
    }
  },
  "files": {
    "file": {
      "f-receipt": {
        "name": "scan_0042.pdf",
        "folder": "Downloads",
        "starred": false,
        "trashed": false,
        "type": "pdf"
      },
      "f-cv": {
        "name": "CV_final_v3.docx",
        "folder": "Downloads",
        "starred": false,
        "trashed": false,
        "type": "docx"
      },
      "f-script": {
        "name": "video-script.md",
        "folder": "Rewind",
        "starred": true,
        "trashed": false,
        "type": "md"
      },
      "f-old": {
        "name": "old_notes (copy).txt",
        "folder": "Downloads",
        "starred": false,
        "trashed": false,
        "type": "txt"
      }
    }
  },
  "notes": {
    "page": {
      "n-groceries": {
        "title": "Groceries",
        "status": "Todo",
        "tags": [
          "home"
        ],
        "due": "2026-12-06",
        "archived": false
      },
      "n-submit": {
        "title": "Submit Rewind to the Builder Challenge",
        "status": "In progress",
        "tags": [
          "rewind"
        ],
        "due": "2026-12-11",
        "archived": false
      },
      "n-gifts": {
        "title": "Christmas gifts",
        "status": "Todo",
        "tags": [
          "family"
        ],
        "due": "2026-12-20",
        "archived": false
      }
    }
  }
};
