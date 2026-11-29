# VARIABLE_AND_VALUE_AUDIT.md

[
  {
    "path": ".oxlintrc.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": ".railway/railway.ts",
    "envVars": [],
    "constants": [
      {
        "name": "partial",
        "value": "\"ai-club-cms\""
      },
      {
        "name": "aiClubCms",
        "value": "service(\"ai-club-cms\", {"
      }
    ]
  },
  {
    "path": "docs/phase2-evidence/browser-qa.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "docs/phase2-evidence/preservation.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "docs/qa-evidence/browser-results.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "package-lock.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "package.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "preserved-baseline.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/analytics-reports.js",
    "envVars": [],
    "constants": [
      {
        "name": "display",
        "value": "v"
      },
      {
        "name": "pct",
        "value": "v"
      },
      {
        "name": "columns",
        "value": "(name,headers,rows)"
      },
      {
        "name": "summary",
        "value": "[['Report type',type],['Date basis','Assessment creation date (UTC)'],['From',filters.from||'All'],['To',filters.to||'All'],['Department',filters.department||'All'],['Academic year',filters.year||'All'],['Batch',filters.batch||'All'],['Category',filters.category||'All'],['Scoring','Latest published evaluated attempt per student and assessment"
      },
      {
        "name": "sheets",
        "value": "[]"
      },
      {
        "name": "s",
        "value": "data.students.find(s"
      },
      {
        "name": "a",
        "value": "data.assessments.find(a"
      },
      {
        "name": "roster",
        "value": "data.assignments.filter(r"
      },
      {
        "name": "d",
        "value": "data.departments.find(d"
      },
      {
        "name": "book",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "sheet",
        "value": "book.addWorksheet(table.name)"
      },
      {
        "name": "doc",
        "value": "new PDFDocument({size:'A4',margin:42,bufferPages:true,info:{Title:report.title,Author:'AI CLUB'}}),chunks"
      },
      {
        "name": "pages",
        "value": "doc.bufferedPageRange()"
      },
      {
        "name": "bottom",
        "value": "doc.page.margins.bottom"
      }
    ]
  },
  {
    "path": "server/app.js",
    "envVars": [
      "ALLOWED_ORIGINS",
      "AI_CLUB_PREVIEW_MODE",
      "NODE_ENV",
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "app",
        "value": "express()"
      },
      {
        "name": "allowedOrigins",
        "value": "new Set((process.env.ALLOWED_ORIGINS || 'http://127.0.0.1:5174,http://localhost:5174')"
      },
      {
        "name": "origin",
        "value": "req.get('origin')"
      }
    ]
  },
  {
    "path": "server/assessment-analytics.js",
    "envVars": [],
    "constants": [
      {
        "name": "date",
        "value": "z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/).refine(v"
      },
      {
        "name": "analyticsFilters",
        "value": "z.object({department:z.string().max(120).default(''),year:z.string().regex(/^[1-6]?$/).default(''),batch:z.string().max(60).default(''),category:z.string().max(100).default(''),from:date,to:date,search:z.string().max(200).default('')}).refine(f"
      },
      {
        "name": "round",
        "value": "n"
      },
      {
        "name": "mean",
        "value": "arr"
      },
      {
        "name": "rate",
        "value": "(n,d)"
      },
      {
        "name": "stats",
        "value": "rows"
      },
      {
        "name": "completion",
        "value": "pairs"
      },
      {
        "name": "s",
        "value": "json(t.published_evaluation,null)"
      },
      {
        "name": "students",
        "value": "(await statement(\"SELECT u.id,u.name,u.member_id,u.status,p.department,p.academic_year FROM users u LEFT JOIN student_profiles p ON p.user_id"
      },
      {
        "name": "assessments",
        "value": "(await statement('SELECT id,title,total_points,category,status,created_at,results_published_at,start_at,end_at,duration_minutes FROM assessments ORDER BY created_at,id').all())"
      },
      {
        "name": "memberships",
        "value": "(await statement(\"SELECT m.student_id,g.batch FROM assessment_group_members m JOIN assessment_student_groups g ON g.id"
      },
      {
        "name": "batches",
        "value": "new Map()"
      },
      {
        "name": "eligible",
        "value": "students.filter(s"
      },
      {
        "name": "selected",
        "value": "assessments.filter(a"
      },
      {
        "name": "sMap",
        "value": "new Map(eligible.map(s"
      },
      {
        "name": "roster",
        "value": "(await statement(`SELECT a.id assessment_id,u.id student_id FROM assessments a JOIN users u ON u.role"
      },
      {
        "name": "allAttempts",
        "value": "(await statement('SELECT id,assessment_id,student_id,attempt_number,status,started_at,submitted_at,score,graded_at,evaluation_version,evaluation_feedback,evaluation_completed_at,published_evaluation FROM assessment_attempts ORDER BY attempt_number,id').all())"
      },
      {
        "name": "pairs",
        "value": "new Map(),byStudent"
      },
      {
        "name": "month",
        "value": "(key)"
      },
      {
        "name": "p",
        "value": "{student:sMap.get(r.student_id),assessment:aMap.get(r.assessment_id),attempts:[]}"
      },
      {
        "name": "awaitingAssessments",
        "value": "new Set()"
      },
      {
        "name": "p",
        "value": "pairs.get(t.assessment_id+':'+t.student_id)"
      },
      {
        "name": "pub",
        "value": "published(t,p.assessment)"
      },
      {
        "name": "r",
        "value": "{id:t.id,studentId:t.student_id,assessmentId:t.assessment_id,assessmentName:p.assessment.title,attemptNumber:t.attempt_number,submittedAt:t.submitted_at||t.started_at,totalPoints:p.assessment.total_points,score:pub.score,percentage:rate(pub.score,p.assessment.total_points),feedback:pub.feedback}"
      },
      {
        "name": "perStudentResults",
        "value": "new Map(),perAssessmentResults"
      },
      {
        "name": "studentRows",
        "value": "eligible.map(s"
      },
      {
        "name": "c",
        "value": "completion(byStudent.get(s.id)||[])"
      },
      {
        "name": "ranked",
        "value": "studentRows.filter(s"
      },
      {
        "name": "assessmentRows",
        "value": "selected.map(a"
      },
      {
        "name": "groups",
        "value": "new Map()"
      },
      {
        "name": "k",
        "value": "String(s[key]||'Unspecified')"
      },
      {
        "name": "ids",
        "value": "new Set(ss.map(s"
      },
      {
        "name": "groupPairs",
        "value": "ss.flatMap(s"
      },
      {
        "name": "distribution",
        "value": "[{label:'0–19%',count:0},{label:'20–39%',count:0},{label:'40–59%',count:0},{label:'60–79%',count:0},{label:'80–100%',count:0}]"
      },
      {
        "name": "monthly",
        "value": "[...months.values()].sort((a,b)"
      },
      {
        "name": "conditions",
        "value": "[\"(l.action LIKE 'assessment.%' OR l.action IN ('user.created','user.updated','user.deleted','user.password_reset'))\",\"l.action NOT IN ('assessment.attempt_started','assessment.attempt_submitted')\"]"
      },
      {
        "name": "args",
        "value": "[]"
      }
    ]
  },
  {
    "path": "server/assessment-assignment.js",
    "envVars": [],
    "constants": [
      {
        "name": "assignmentSchema",
        "value": "z.object({"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID(), known"
      },
      {
        "name": "insert",
        "value": "statement('INSERT INTO assessment_group_members(group_id,student_id) VALUES (?,?)')"
      },
      {
        "name": "all",
        "value": "(await students()),active"
      },
      {
        "name": "available",
        "value": "(await groups())"
      },
      {
        "name": "selectedGroups",
        "value": "available.filter(g"
      },
      {
        "name": "selectedMembers",
        "value": "new Set(selectedGroups.flatMap(g"
      },
      {
        "name": "batchMembers",
        "value": "new Set(available.filter(g"
      },
      {
        "name": "ids",
        "value": "active.filter(s"
      },
      {
        "name": "insert",
        "value": "statement('INSERT INTO assessment_assigned_students (assessment_id,student_id) VALUES (?,?)')"
      },
      {
        "name": "submitted",
        "value": "new Set((await statement(\"SELECT DISTINCT student_id FROM assessment_attempts WHERE assessment_id"
      },
      {
        "name": "started",
        "value": "new Set((await statement(\"SELECT DISTINCT student_id FROM assessment_attempts WHERE assessment_id"
      }
    ]
  },
  {
    "path": "server/assessment-evaluations.js",
    "envVars": [],
    "constants": [
      {
        "name": "evaluationInput",
        "value": "z.object({"
      },
      {
        "name": "round",
        "value": "n"
      },
      {
        "name": "percentage",
        "value": "(score,total)"
      },
      {
        "name": "assigned",
        "value": "await statement(`SELECT tq.question_id,tq.position,tq.assigned_points,tq.snapshot_json,"
      },
      {
        "name": "snapshot",
        "value": "json(row.snapshot_json,{}),options"
      },
      {
        "name": "answer",
        "value": "{selected_option:row.selected_option,selected_option_id:row.selected_option_id,selected_options_json:row.selected_options_json||'[]',selected_option_ids_json:row.selected_option_ids_json||'[]',code_answer:row.code_answer||''}"
      },
      {
        "name": "grade",
        "value": "gradeObjective({question_type:snapshot.kind,correct_option:snapshot.correctOption,correct_option_id:snapshot.correctOptionId,"
      },
      {
        "name": "answered",
        "value": "answer.selected_option_id!"
      },
      {
        "name": "responseStatus",
        "value": "['descriptive','coding'].includes(snapshot.kind)?(answered?(row.awarded_points"
      },
      {
        "name": "e",
        "value": "new Error(message)"
      },
      {
        "name": "t",
        "value": "(await statement('SELECT * FROM assessment_attempts WHERE id"
      },
      {
        "name": "before",
        "value": "(await evaluationState(t)),rows"
      },
      {
        "name": "update",
        "value": "statement('INSERT INTO assessment_answers(attempt_id,question_id,awarded_points,deducted_points,feedback,manual_override,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(attempt_id,question_id) DO UPDATE SET awarded_points"
      },
      {
        "name": "q",
        "value": "byId.get(item.id)"
      },
      {
        "name": "editable",
        "value": "manual(q)||kindOf(q)"
      },
      {
        "name": "next",
        "value": "(await reviewQuestions(t))"
      },
      {
        "name": "pending",
        "value": "next.some(q"
      },
      {
        "name": "score",
        "value": "round(Math.max(0,next.reduce((sum,q)"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "after",
        "value": "(await evaluationState((await statement('SELECT * FROM assessment_attempts WHERE id"
      },
      {
        "name": "attempts",
        "value": "(await statement(\"SELECT * FROM assessment_attempts WHERE assessment_id"
      },
      {
        "name": "republish",
        "value": "Boolean(assessment.results_published_at)"
      },
      {
        "name": "before",
        "value": "publishedState(t),after"
      },
      {
        "name": "assessments",
        "value": "(await statement(\"SELECT * FROM assessments ORDER BY created_at DESC\").all())"
      },
      {
        "name": "active",
        "value": "(await filterSequential(assessments,async a"
      },
      {
        "name": "all",
        "value": "[]"
      },
      {
        "name": "roster",
        "value": "(await assignmentRoster(a)),attempts"
      },
      {
        "name": "students",
        "value": "new Map(roster.map(s"
      },
      {
        "name": "own",
        "value": "attempts.filter(t"
      },
      {
        "name": "base",
        "value": "{assessmentId:a.id,assessmentName:a.title,assessmentStatus:a.status,resultsPublishedAt:a.results_published_at,studentId:s.id,studentName:s.name,memberId:s.member_id,department:s.department||'',batch:s.batch||'',section:s.section||'',academicYear:s.academic_year,totalPoints:a.total_points,hasSubmitted:submitted.length>0}"
      },
      {
        "name": "pairs",
        "value": "new Map(all.map(r"
      },
      {
        "name": "counts",
        "value": "{totalAssessments:assessments.length,assigned:pairs.size,submitted:[...pairs.values()].filter(Boolean).length,notSubmitted:[...pairs.values()].filter(v"
      },
      {
        "name": "contains",
        "value": "(v,s)"
      },
      {
        "name": "rows",
        "value": "all.filter(r"
      },
      {
        "name": "rows",
        "value": "(await statement(\"SELECT t.*,a.title,a.total_points,a.results_published_at FROM assessment_attempts t JOIN assessments a ON a.id"
      },
      {
        "name": "workbook",
        "value": "new ExcelJS.Workbook(),sheet"
      }
    ]
  },
  {
    "path": "server/assessment-question-types.js",
    "envVars": [],
    "constants": [
      {
        "name": "questionTypes",
        "value": "['mcq','multiple_select','true_false','short_answer','descriptive','coding']"
      },
      {
        "name": "kindOf",
        "value": "q"
      },
      {
        "name": "storageKind",
        "value": "type"
      },
      {
        "name": "manual",
        "value": "q"
      },
      {
        "name": "normalizeAnswer",
        "value": "value"
      },
      {
        "name": "questionSchema",
        "value": "z.object({"
      },
      {
        "name": "issue",
        "value": "message"
      },
      {
        "name": "type",
        "value": "kindOf(q)"
      },
      {
        "name": "actualIds",
        "value": "json(a?.selected_option_ids_json||'[]',[]).sort(),expectedIds"
      },
      {
        "name": "actual",
        "value": "json(a?.selected_options_json||'[]',[]).sort((x,y)"
      }
    ]
  },
  {
    "path": "server/assessment-store.js",
    "envVars": [],
    "constants": [
      {
        "name": "scope",
        "value": "new AsyncLocalStorage()"
      },
      {
        "name": "exec",
        "value": "async(values)"
      },
      {
        "name": "all",
        "value": "async(...values)"
      },
      {
        "name": "r",
        "value": "(await all(...values))[0]"
      },
      {
        "name": "existing",
        "value": "scope.getStore()"
      },
      {
        "name": "name",
        "value": "'assessment_sp_'+(++existing.serial)"
      },
      {
        "name": "value",
        "value": "await fn()"
      },
      {
        "name": "result",
        "value": "[]"
      },
      {
        "name": "result",
        "value": "[]"
      },
      {
        "name": "originals",
        "value": "{json:res.json,send:res.send,end:res.end}"
      }
    ]
  },
  {
    "path": "server/auth.js",
    "envVars": [
      "NODE_ENV",
      "NODE_ENV",
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "COOKIE",
        "value": "'aiclub_session'"
      },
      {
        "name": "SESSION_DAYS",
        "value": "30"
      },
      {
        "name": "tokenHash",
        "value": "(token)"
      },
      {
        "name": "token",
        "value": "crypto.randomBytes(32).toString('base64url')"
      },
      {
        "name": "maxAge",
        "value": "(remember ? SESSION_DAYS : 1) * 24 * 60 * 60 * 1000"
      },
      {
        "name": "expiresAt",
        "value": "new Date(Date.now() + maxAge).toISOString()"
      },
      {
        "name": "token",
        "value": "req.cookies?.[COOKIE]"
      },
      {
        "name": "token",
        "value": "req.cookies?.[COOKIE]"
      },
      {
        "name": "row",
        "value": "await queryOne("
      },
      {
        "name": "user",
        "value": "await sessionUser(req)"
      },
      {
        "name": "user",
        "value": "await sessionUser(req)"
      },
      {
        "name": "res",
        "value": "await query('DELETE FROM sessions WHERE user_id"
      }
    ]
  },
  {
    "path": "server/community-backup.js",
    "envVars": [],
    "constants": [
      {
        "name": "digest",
        "value": "buffer"
      },
      {
        "name": "target",
        "value": "path.resolve(root,key),relative"
      },
      {
        "name": "database",
        "value": "new Database(databasePath,{readonly:true,fileMustExist:true})"
      },
      {
        "name": "snapshot",
        "value": "new Database(report.backupPath,{readonly:true,fileMustExist:true})"
      },
      {
        "name": "keys",
        "value": "snapshot.prepare(`SELECT storage_key,size FROM files"
      },
      {
        "name": "mediaDir",
        "value": "report.backupPath+'.media'"
      },
      {
        "name": "media",
        "value": "keys.map(row"
      },
      {
        "name": "source",
        "value": "privateFilePath(uploadDir,row.storage_key)"
      },
      {
        "name": "bytes",
        "value": "fs.readFileSync(source)"
      },
      {
        "name": "destination",
        "value": "privateFilePath(mediaDir,row.storage_key)"
      },
      {
        "name": "manifest",
        "value": "{database:path.basename(report.backupPath),databaseSha256:digest(fs.readFileSync(report.backupPath)),media,"
      },
      {
        "name": "manifestPath",
        "value": "report.backupPath+'.manifest.json'"
      },
      {
        "name": "manifest",
        "value": "JSON.parse(fs.readFileSync(manifestPath,'utf8'))"
      },
      {
        "name": "databasePath",
        "value": "privateFilePath(path.dirname(manifestPath),manifest.database)"
      },
      {
        "name": "mediaDir",
        "value": "databasePath+'.media'"
      },
      {
        "name": "bytes",
        "value": "fs.readFileSync(privateFilePath(mediaDir,file.key))"
      },
      {
        "name": "database",
        "value": "new Database(databasePath,{readonly:true,fileMustExist:true})"
      }
    ]
  },
  {
    "path": "server/community-events.js",
    "envVars": [],
    "constants": [
      {
        "name": "communityEvents",
        "value": "new EventEmitter()"
      }
    ]
  },
  {
    "path": "server/community-media.js",
    "envVars": [],
    "constants": [
      {
        "name": "mediaRouter",
        "value": "Router()"
      },
      {
        "name": "MAX_BYTES",
        "value": "5 * 1024 * 1024"
      },
      {
        "name": "upload",
        "value": "multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1, fields: 0, parts: 1 } })"
      },
      {
        "name": "uploadLimit",
        "value": "rateLimit({"
      },
      {
        "name": "release",
        "value": "()"
      },
      {
        "name": "length",
        "value": "buffer.readUInt32BE(offset)"
      },
      {
        "name": "image",
        "value": "sharp(file.buffer, { limitInputPixels: 20000000, failOn: 'warning' })"
      },
      {
        "name": "metadata",
        "value": "await image.metadata()"
      },
      {
        "name": "expected",
        "value": "{ 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }[file.mimetype]"
      },
      {
        "name": "output",
        "value": "await image"
      },
      {
        "name": "thumbnail",
        "value": "await sharp(output.data)"
      },
      {
        "name": "expired",
        "value": "await queryRows("
      },
      {
        "name": "variants",
        "value": "await queryRows("
      },
      {
        "name": "saved",
        "value": "[]"
      },
      {
        "name": "prepared",
        "value": "await prepareCommunityImage(req.file)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "expiresAt",
        "value": "new Date(Date.now() + 86400000).toISOString()"
      },
      {
        "name": "record",
        "value": "await storeUpload("
      },
      {
        "name": "usage",
        "value": "await tx.queryOne("
      },
      {
        "name": "storedRow",
        "value": "await tx.queryOne("
      },
      {
        "name": "stored",
        "value": "Number(storedRow?.size) || 0"
      },
      {
        "name": "usageCount",
        "value": "Number(usage?.count) || 0"
      },
      {
        "name": "usageSize",
        "value": "Number(usage?.size) || 0"
      },
      {
        "name": "total",
        "value": "saved.reduce((sum, file)"
      },
      {
        "name": "media",
        "value": "await queryOne("
      },
      {
        "name": "staged",
        "value": "media?.state"
      },
      {
        "name": "attached",
        "value": "media?.state"
      },
      {
        "name": "variant",
        "value": "req.path.endsWith('/thumbnail') ? 'thumbnail' : 'image'"
      },
      {
        "name": "record",
        "value": "await queryOne("
      },
      {
        "name": "media",
        "value": "await queryOne("
      },
      {
        "name": "variants",
        "value": "await queryRows("
      }
    ]
  },
  {
    "path": "server/community.js",
    "envVars": [],
    "constants": [
      {
        "name": "TAGS",
        "value": "['AI', 'ML', 'Projects', 'Help', 'Events', 'Announcements']"
      },
      {
        "name": "canModerate",
        "value": "(user)"
      },
      {
        "name": "error",
        "value": "new Error(message)"
      },
      {
        "name": "httpsUrl",
        "value": "z.union([z.literal(''), z.string().url().max(1500)]).default('').superRefine((value, ctx)"
      },
      {
        "name": "url",
        "value": "new URL(value)"
      },
      {
        "name": "postSchema",
        "value": "z.object({"
      },
      {
        "name": "commentSchema",
        "value": "z.object({"
      },
      {
        "name": "reasonSchema",
        "value": "z.object({"
      },
      {
        "name": "pageSchema",
        "value": "z.object({"
      },
      {
        "name": "joins",
        "value": "' LEFT JOIN users u ON u.id"
      },
      {
        "name": "authorColumns",
        "value": "'u.name AS author_name, u.status AS author_status, p.avatar_file_id AS author_avatar'"
      },
      {
        "name": "postSelect",
        "value": "`SELECT x.*, ${authorColumns},"
      },
      {
        "name": "commentSelect",
        "value": "`SELECT x.*, ${authorColumns},"
      },
      {
        "name": "active",
        "value": "row.author_id && row.author_status"
      },
      {
        "name": "row",
        "value": "await rawPost(id, userId, runner)"
      },
      {
        "name": "row",
        "value": "await visiblePost(id, userId, runner)"
      },
      {
        "name": "row",
        "value": "await rawComment(id, userId, runner)"
      },
      {
        "name": "ids",
        "value": "rows.map((r)"
      },
      {
        "name": "images",
        "value": "await queryRows("
      },
      {
        "name": "visible",
        "value": "row.status"
      },
      {
        "name": "runner",
        "value": "tx ? tx.query.bind(tx) : query"
      },
      {
        "name": "runnerRows",
        "value": "tx ? tx.queryRows.bind(tx) : queryRows"
      },
      {
        "name": "runnerOne",
        "value": "tx ? tx.queryOne.bind(tx) : queryOne"
      },
      {
        "name": "existing",
        "value": "await runnerRows('SELECT media_id FROM community_post_attachments WHERE post_id"
      },
      {
        "name": "media",
        "value": "await runnerOne("
      },
      {
        "name": "item",
        "value": "items[index]"
      },
      {
        "name": "runner",
        "value": "tx ? tx.query.bind(tx) : query"
      },
      {
        "name": "table",
        "value": "type"
      },
      {
        "name": "column",
        "value": "type"
      },
      {
        "name": "scoreRow",
        "value": "await tx.queryOne("
      }
    ]
  },
  {
    "path": "server/config.js",
    "envVars": [
      "NODE_ENV",
      "AI_CLUB_ISOLATED_TEST"
    ],
    "constants": [
      {
        "name": "value",
        "value": "process.env[name]"
      },
      {
        "name": "raw",
        "value": "process.env[name]"
      },
      {
        "name": "parsed",
        "value": "Number(raw)"
      },
      {
        "name": "isTest",
        "value": "process.env.NODE_ENV"
      },
      {
        "name": "NODE_ENV",
        "value": "optional_env('NODE_ENV', 'development')"
      },
      {
        "name": "isProduction",
        "value": "NODE_ENV"
      },
      {
        "name": "DATABASE_URL",
        "value": "isTest"
      },
      {
        "name": "config",
        "value": "Object.freeze({"
      }
    ]
  },
  {
    "path": "server/csrf.js",
    "envVars": [
      "NODE_ENV",
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "COOKIE",
        "value": "'aiclub_csrf'"
      },
      {
        "name": "existing",
        "value": "req.cookies?.[COOKIE]"
      },
      {
        "name": "token",
        "value": "typeof existing"
      },
      {
        "name": "cookieToken",
        "value": "req.cookies?.[COOKIE]"
      },
      {
        "name": "headerToken",
        "value": "req.get('x-csrf-token')"
      },
      {
        "name": "cookieBuffer",
        "value": "Buffer.from(cookieToken)"
      },
      {
        "name": "headerBuffer",
        "value": "Buffer.from(headerToken)"
      }
    ]
  },
  {
    "path": "server/data/qa-demo-credentials.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/db.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/image-security.js",
    "envVars": [],
    "constants": [
      {
        "name": "formats",
        "value": "{"
      },
      {
        "name": "profileImageMimeTypes",
        "value": "new Set(Object.keys(formats))"
      },
      {
        "name": "format",
        "value": "formats[file?.mimetype]"
      },
      {
        "name": "error",
        "value": "new Error('The selected file is not a valid JPEG, PNG, or WebP image.')"
      }
    ]
  },
  {
    "path": "server/index.js",
    "envVars": [
      "DATABASE_URL",
      "PORT",
      "NODE_ENV",
      "NODE_ENV",
      "AI_CLUB_DEMO_MODE",
      "AI_CLUB_DEMO_MODE"
    ],
    "constants": [
      {
        "name": "app",
        "value": "createApp()"
      },
      {
        "name": "port",
        "value": "Number(process.env.PORT || 3002)"
      },
      {
        "name": "here",
        "value": "path.dirname(fileURLToPath(import.meta.url))"
      },
      {
        "name": "dist",
        "value": "path.resolve(here,'..','dist')"
      },
      {
        "name": "listenHost",
        "value": "process.env.AI_CLUB_DEMO_MODE"
      }
    ]
  },
  {
    "path": "server/migrations/pg-runner.js",
    "envVars": [
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "migrationDir",
        "value": "path.join(path.dirname(fileURLToPath(import.meta.url)), 'pg')"
      },
      {
        "name": "migrationPattern",
        "value": "/^(\\d{3})_([a-z0-9_]+)\\.sql$/"
      },
      {
        "name": "maxVersion",
        "value": "process.env.NODE_ENV"
      },
      {
        "name": "sql",
        "value": "fs.readFileSync(path.join(migrationDir, file), 'utf8')"
      },
      {
        "name": "client",
        "value": "await pool.connect()"
      },
      {
        "name": "migrations",
        "value": "loadPostgresMigrations()"
      },
      {
        "name": "appliedRes",
        "value": "await client.query("
      },
      {
        "name": "appliedMap",
        "value": "new Map(appliedRes.rows.map(r"
      },
      {
        "name": "record",
        "value": "appliedMap.get(m.version)"
      },
      {
        "name": "pending",
        "value": "migrations.filter(m"
      },
      {
        "name": "completed",
        "value": "[]"
      },
      {
        "name": "expected",
        "value": "loadPostgresMigrations()"
      }
    ]
  },
  {
    "path": "server/migrations/runner.js",
    "envVars": [],
    "constants": [
      {
        "name": "migrationDir",
        "value": "path.dirname(fileURLToPath(import.meta.url))"
      },
      {
        "name": "migrationPattern",
        "value": "/^(\\d{3})_([a-z0-9_]+)\\.sql$/"
      },
      {
        "name": "sql",
        "value": "fs.readFileSync(path.join(migrationDir,file),'utf8')"
      },
      {
        "name": "safe",
        "value": "table.replaceAll('\"','\"\"')"
      },
      {
        "name": "integrity",
        "value": "database.pragma('integrity_check')"
      },
      {
        "name": "foreignKeyViolations",
        "value": "database.pragma('foreign_key_check')"
      },
      {
        "name": "sourceTables",
        "value": "tableNames(database)"
      },
      {
        "name": "sourceCounts",
        "value": "rowCounts(database,sourceTables)"
      },
      {
        "name": "stamp",
        "value": "new Date().toISOString().replace(/[:.]/g,'-')"
      },
      {
        "name": "suffix",
        "value": "crypto.randomBytes(4).toString('hex')"
      },
      {
        "name": "backupPath",
        "value": "path.join(backupDir,`pre-migration-${stamp}-${suffix}.db`)"
      },
      {
        "name": "restorePath",
        "value": "path.join(backupDir,`restore-check-${stamp}-${suffix}.db`)"
      },
      {
        "name": "escaped",
        "value": "backupPath.replaceAll(\"'\",\"''\")"
      },
      {
        "name": "restored",
        "value": "new Database(restorePath,{ readonly:true,fileMustExist:true })"
      },
      {
        "name": "verification",
        "value": "verifyDatabase(restored)"
      },
      {
        "name": "migrations",
        "value": "migrationFiles()"
      },
      {
        "name": "appliedRows",
        "value": "migrationTableExists(database)"
      },
      {
        "name": "applied",
        "value": "new Map(appliedRows.map(row"
      },
      {
        "name": "recorded",
        "value": "applied.get(migration.version)"
      },
      {
        "name": "pending",
        "value": "migrations.filter(migration"
      },
      {
        "name": "applicationTables",
        "value": "tableNames(database).filter(name"
      },
      {
        "name": "completed",
        "value": "[]"
      },
      {
        "name": "foreignKeysWereEnabled",
        "value": "database.pragma('foreign_keys',{ simple:true })"
      }
    ]
  },
  {
    "path": "server/news/catalog.js",
    "envVars": [],
    "constants": [
      {
        "name": "sourceCatalog",
        "value": "JSON.parse(fs.readFileSync(new URL('./sources.json',import.meta.url),'utf8'))"
      },
      {
        "name": "approvedSourceIds",
        "value": "sourceCatalog.filter(source"
      }
    ]
  },
  {
    "path": "server/news/fetch.js",
    "envVars": [],
    "constants": [
      {
        "name": "url",
        "value": "new URL(source.url)"
      },
      {
        "name": "addresses",
        "value": "await Promise.race([lookup(url.hostname,{ family:4,all:true,verbatim:true }),new Promise((_,reject)"
      },
      {
        "name": "address",
        "value": "addresses.find(item"
      },
      {
        "name": "request",
        "value": "https.get(url,{"
      },
      {
        "name": "error",
        "value": "new Error(`Source HTTP ${response.statusCode}"
      },
      {
        "name": "retry",
        "value": "response.headers['retry-after']"
      },
      {
        "name": "chunks",
        "value": "[]"
      },
      {
        "name": "timer",
        "value": "setTimeout(()"
      }
    ]
  },
  {
    "path": "server/news/normalize.js",
    "envVars": [],
    "constants": [
      {
        "name": "plainText",
        "value": "(value,limit"
      },
      {
        "name": "list",
        "value": "value"
      },
      {
        "name": "text",
        "value": "value"
      },
      {
        "name": "date",
        "value": "new Date(value)"
      },
      {
        "name": "root",
        "value": "new XMLParser({ ignoreAttributes:false,removeNSPrefix:true,parseTagValue:false,processEntities:true,htmlEntities:false }).parse(xml)"
      },
      {
        "name": "isAtom",
        "value": "Boolean(root.feed)"
      },
      {
        "name": "links",
        "value": "list(entry.link)"
      },
      {
        "name": "link",
        "value": "isAtom ? links.find(item"
      },
      {
        "name": "title",
        "value": "plainText(entry.title,220)"
      },
      {
        "name": "eventStart",
        "value": "source.feedDateMeaning"
      },
      {
        "name": "publishedAt",
        "value": "source.feedDateMeaning"
      },
      {
        "name": "canonical",
        "value": "new URL(canonicalUrl)"
      },
      {
        "name": "category",
        "value": "newsCategory([...entry.categories,title].join(' '))"
      },
      {
        "name": "finalCategory",
        "value": "source.contentType"
      },
      {
        "name": "summary",
        "value": "source.summaryMode"
      }
    ]
  },
  {
    "path": "server/news/routes.js",
    "envVars": [],
    "constants": [
      {
        "name": "service",
        "value": "createNewsService(db)"
      },
      {
        "name": "sourceFor",
        "value": "id"
      },
      {
        "name": "date",
        "value": "z.string().datetime({offset:true}).nullable().default(null)"
      },
      {
        "name": "short",
        "value": "z.string().trim().max(300).nullable().default(null)"
      },
      {
        "name": "url",
        "value": "z.string().max(2000).refine(value"
      },
      {
        "name": "opportunitySchema",
        "value": "z.object({"
      },
      {
        "name": "editSchema",
        "value": "z.object({"
      },
      {
        "name": "joined",
        "value": "`FROM content_entries c LEFT JOIN news_details n ON n.content_id"
      },
      {
        "name": "categorySql",
        "value": "`COALESCE(n.category,CASE"
      },
      {
        "name": "columns",
        "value": "`c.*,n.source_id,n.canonical_url,n.category AS news_category,n.content_type,n.approval,n.featured AS news_featured,"
      },
      {
        "name": "source",
        "value": "sourceFor(row.source_id)"
      },
      {
        "name": "payload",
        "value": "db.json(row.payload,{})"
      },
      {
        "name": "details",
        "value": "{opportunity:db.json(row.opportunity,{}),expires_at:row.expires_at}"
      },
      {
        "name": "timing",
        "value": "opportunityState(details)"
      },
      {
        "name": "news",
        "value": "{sourceId:row.source_id || null,sourceName:source?.name || null,sourceUrl:row.canonical_url || null,"
      },
      {
        "name": "pagination",
        "value": "query"
      },
      {
        "name": "publicNewsRouter",
        "value": "Router()"
      },
      {
        "name": "values",
        "value": "[approvedSourceIds]"
      },
      {
        "name": "filters",
        "value": "[\"c.page_key"
      },
      {
        "name": "archived",
        "value": "`(COALESCE(n.archived,FALSE) OR (COALESCE(n.auto_archive,FALSE) AND COALESCE(NULLIF(n.opportunity->>'endDate','')::timestamptz,n.expires_at)<"
      },
      {
        "name": "where",
        "value": "filters.join(' AND ')"
      },
      {
        "name": "count",
        "value": "await db.queryOne(`SELECT COUNT(*)::int AS total ${joined} WHERE ${where}`,values)"
      },
      {
        "name": "rows",
        "value": "await db.queryRows(`SELECT ${columns} ${joined} WHERE ${where}"
      },
      {
        "name": "adminNewsRouter",
        "value": "Router()"
      },
      {
        "name": "values",
        "value": "[]"
      },
      {
        "name": "filters",
        "value": "[\"c.page_key"
      },
      {
        "name": "where",
        "value": "filters.join(' AND ')"
      },
      {
        "name": "count",
        "value": "await db.queryOne(`SELECT COUNT(*)::int AS total ${joined} WHERE ${where}`,values)"
      },
      {
        "name": "rows",
        "value": "await db.queryRows(`SELECT ${columns} ${joined} WHERE ${where} ORDER BY c.updated_at DESC,c.id LIMIT $${values.length+1} OFFSET $${values.length+2}`,[...values,limit,offset])"
      },
      {
        "name": "states",
        "value": "await db.queryRows('SELECT * FROM news_sources ORDER BY id')"
      },
      {
        "name": "source",
        "value": "sourceFor(req.params.id)"
      },
      {
        "name": "input",
        "value": "z.object({category:z.enum(NEWS_CATEGORIES),autoPublish:z.boolean()}).parse(req.body)"
      },
      {
        "name": "result",
        "value": "await service.collect({trigger:'admin',actorId:req.user.id})"
      },
      {
        "name": "input",
        "value": "editSchema.parse(req.body)"
      },
      {
        "name": "id",
        "value": "req.params.id || crypto.randomUUID()"
      },
      {
        "name": "existing",
        "value": "req.params.id ? await tx.queryOne(`SELECT c.*,n.source_id,n.canonical_url FROM content_entries c LEFT JOIN news_details n ON n.content_id"
      },
      {
        "name": "error",
        "value": "new Error('News entry not found.')"
      },
      {
        "name": "source",
        "value": "sourceFor(existing?.source_id)"
      },
      {
        "name": "error",
        "value": "new Error('Approve the entry before publishing.')"
      },
      {
        "name": "state",
        "value": "await tx.queryOne('SELECT enabled FROM news_sources WHERE id"
      },
      {
        "name": "error",
        "value": "new Error('Disabled or unverified sources cannot be published.')"
      },
      {
        "name": "payload",
        "value": "{...db.json(existing?.payload,{}),category:input.category,featured:input.featured}"
      },
      {
        "name": "canonicalUrl",
        "value": "existing?.source_id ? existing.canonical_url : input.sourceUrl ? safeNewsUrl(input.sourceUrl) : null"
      },
      {
        "name": "values",
        "value": "[id,plainText(input.title,220),plainText(input.summary,600),existing?.source_id?'':plainText(input.body,10000),JSON.stringify(payload),input.status,req.user.id]"
      },
      {
        "name": "opportunity",
        "value": "Object.fromEntries(Object.entries(input.opportunity).map(([key,value])"
      },
      {
        "name": "result",
        "value": "await db.query(\"DELETE FROM content_entries WHERE id"
      }
    ]
  },
  {
    "path": "server/news/scheduler.js",
    "envVars": [
      "NEWS_CRON_SECRET"
    ],
    "constants": [
      {
        "name": "schedulerNewsRouter",
        "value": "Router()"
      },
      {
        "name": "secret",
        "value": "process.env.NEWS_CRON_SECRET"
      },
      {
        "name": "bearer",
        "value": "req.get('authorization') || ''"
      },
      {
        "name": "expected",
        "value": "Buffer.from(`Bearer ${secret || ''}`)"
      },
      {
        "name": "supplied",
        "value": "Buffer.from(bearer)"
      }
    ]
  },
  {
    "path": "server/news/service.js",
    "envVars": [],
    "constants": [
      {
        "name": "publicNewsCondition",
        "value": "`c.status"
      },
      {
        "name": "row",
        "value": "await db.queryOne(`INSERT INTO news_ingestion_leases (id,owner,expires_at) VALUES ($1,$2,NOW()+$3*INTERVAL '1 second')"
      },
      {
        "name": "id",
        "value": "'news-'+crypto.createHash('sha256').update(article.canonicalUrl).digest('hex')"
      },
      {
        "name": "state",
        "value": "await tx.queryOne('SELECT enabled FROM news_sources WHERE id"
      },
      {
        "name": "policy",
        "value": "await tx.queryOne('SELECT auto_publish FROM news_category_policies WHERE category"
      },
      {
        "name": "auto",
        "value": "policy?.auto_publish && ['AI News','Technology News'].includes(article.category)"
      },
      {
        "name": "duplicate",
        "value": "await tx.queryOne('SELECT content_id FROM news_details WHERE canonical_url"
      },
      {
        "name": "created",
        "value": "await tx.queryOne(`INSERT INTO content_entries (id,type,page_key,section_key,title,excerpt,body,payload,status,published_at)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "results",
        "value": "[]"
      },
      {
        "name": "enabled",
        "value": "await db.queryRows('SELECT id FROM news_sources WHERE enabled"
      },
      {
        "name": "deadline",
        "value": "Date.now()+60000"
      },
      {
        "name": "source",
        "value": "sourceCatalog.find(item"
      },
      {
        "name": "result",
        "value": "{sourceId,status:'success',inserted:0,duplicate:0,rejected:0}"
      },
      {
        "name": "state",
        "value": "await storeArticle(article,source)"
      },
      {
        "name": "failed",
        "value": "results.filter(item"
      },
      {
        "name": "status",
        "value": "failed ? (failed"
      }
    ]
  },
  {
    "path": "server/news/sources.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/notifications.js",
    "envVars": [],
    "constants": [
      {
        "name": "kinds",
        "value": "new Set(['community_post','community_reply','site_update','news_update','assessment_update','direct_message'])"
      },
      {
        "name": "safeLink",
        "value": "link"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "recipients",
        "value": "new Set([authorId,parentAuthorId].filter(Boolean))"
      }
    ]
  },
  {
    "path": "server/passwords.js",
    "envVars": [],
    "constants": [
      {
        "name": "scrypt",
        "value": "promisify(crypto.scrypt)"
      },
      {
        "name": "salt",
        "value": "crypto.randomBytes(16).toString('hex')"
      },
      {
        "name": "derived",
        "value": "await scrypt(password,salt,64)"
      },
      {
        "name": "derived",
        "value": "Buffer.from(await scrypt(password,salt,64))"
      },
      {
        "name": "expected",
        "value": "Buffer.from(expectedHex,'hex')"
      }
    ]
  },
  {
    "path": "server/permissions.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/pg.js",
    "envVars": [
      "DATABASE_URL",
      "NODE_ENV",
      "PG_REJECT_UNAUTHORIZED",
      "AI_CLUB_PREVIEW_MODE",
      "RENDER_EXPECTED_DB_HOST",
      "DATABASE_SSL",
      "PG_POOL_MAX",
      "PG_IDLE_TIMEOUT",
      "PG_CONNECT_TIMEOUT",
      "NODE_ENV",
      "LOG_SQL_ERRORS",
      "NODE_ENV",
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "connectionString",
        "value": "process.env.DATABASE_URL"
      },
      {
        "name": "isProduction",
        "value": "process.env.NODE_ENV"
      },
      {
        "name": "dbUrl",
        "value": "new URL(connectionString)"
      },
      {
        "name": "isLocal",
        "value": "['127.0.0.1','localhost','[::1]'].includes(dbUrl.hostname)"
      },
      {
        "name": "skipCertificateVerification",
        "value": "process.env.PG_REJECT_UNAUTHORIZED"
      },
      {
        "name": "allowedPreviewHost",
        "value": "'dpg-dbcu193ncjis73dl38mg-a'"
      },
      {
        "name": "pool",
        "value": "new Pool(createPoolConfig())"
      },
      {
        "name": "now",
        "value": "()"
      },
      {
        "name": "json",
        "value": "(value, fallback"
      },
      {
        "name": "char",
        "value": "text[i]"
      },
      {
        "name": "lockStorage",
        "value": "new AsyncLocalStorage()"
      },
      {
        "name": "prevLock",
        "value": "globalLock"
      },
      {
        "name": "store",
        "value": "lockStorage.getStore()"
      },
      {
        "name": "pgSql",
        "value": "sqlToPg(text)"
      },
      {
        "name": "innerStore",
        "value": "lockStorage.getStore()"
      },
      {
        "name": "pgSql",
        "value": "sqlToPg(text)"
      },
      {
        "name": "pgSql",
        "value": "sqlToPg(text)"
      },
      {
        "name": "res",
        "value": "await pool.query(pgSql, params)"
      },
      {
        "name": "res",
        "value": "await query(text, params)"
      },
      {
        "name": "res",
        "value": "await query(text, params)"
      },
      {
        "name": "client",
        "value": "await pool.connect()"
      },
      {
        "name": "tx",
        "value": "{"
      },
      {
        "name": "result",
        "value": "await callback(tx)"
      },
      {
        "name": "q",
        "value": "tx ? tx.query.bind(tx) : query"
      }
    ]
  },
  {
    "path": "server/profiles.js",
    "envVars": [],
    "constants": [
      {
        "name": "resolveRunner",
        "value": "(runner)"
      },
      {
        "name": "q",
        "value": "resolveRunner(runner)"
      },
      {
        "name": "q",
        "value": "resolveRunner(runner)"
      },
      {
        "name": "q",
        "value": "resolveRunner(runner)"
      },
      {
        "name": "rows",
        "value": "await queryRows("
      },
      {
        "name": "skills",
        "value": "row.skills && Array.isArray(row.skills) ? row.skills : await profileSkills(row.id)"
      }
    ]
  },
  {
    "path": "server/routes/admin.js",
    "envVars": [
      "MAX_UPLOAD_BYTES"
    ],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "contentPermissions",
        "value": "["
      },
      {
        "name": "requireAnyContentPermission",
        "value": "(req, res, next)"
      },
      {
        "name": "permissionForContent",
        "value": "(content)"
      },
      {
        "name": "allowedMime",
        "value": "new Set(["
      },
      {
        "name": "upload",
        "value": "multer({"
      },
      {
        "name": "scalar",
        "value": "async (sql)"
      },
      {
        "name": "row",
        "value": "await queryOne(sql)"
      },
      {
        "name": "recent",
        "value": "hasPermission(req.user, PERMISSIONS.READ_AUDIT)"
      },
      {
        "name": "items",
        "value": "await queryRows("
      },
      {
        "name": "items",
        "value": "("
      },
      {
        "name": "input",
        "value": "contentSchema.parse(req.body)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "publishedAt",
        "value": "input.status"
      },
      {
        "name": "input",
        "value": "contentSchema.parse(req.body)"
      },
      {
        "name": "existing",
        "value": "await queryOne('SELECT * FROM content_entries WHERE id"
      },
      {
        "name": "aggregated",
        "value": "await queryOne('SELECT source_id FROM news_details WHERE content_id"
      },
      {
        "name": "publishedAt",
        "value": "input.status"
      },
      {
        "name": "existing",
        "value": "await queryOne('SELECT title, type, page_key FROM content_entries WHERE id"
      },
      {
        "name": "items",
        "value": "await queryRows("
      },
      {
        "name": "input",
        "value": "categorySchema.parse(req.body)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "input",
        "value": "categorySchema.parse(req.body)"
      },
      {
        "name": "result",
        "value": "await query("
      },
      {
        "name": "result",
        "value": "await query('DELETE FROM gallery_categories WHERE id"
      },
      {
        "name": "items",
        "value": "await queryRows("
      },
      {
        "name": "input",
        "value": "gallerySchema.parse(req.body)"
      },
      {
        "name": "file",
        "value": "await queryOne(\"SELECT id, kind FROM files WHERE id"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "input",
        "value": "gallerySchema.parse(req.body)"
      },
      {
        "name": "file",
        "value": "await queryOne(\"SELECT id, kind FROM files WHERE id"
      },
      {
        "name": "result",
        "value": "await tx.query("
      },
      {
        "name": "result",
        "value": "await query('DELETE FROM gallery_items WHERE id"
      },
      {
        "name": "items",
        "value": "await queryRows("
      },
      {
        "name": "saved",
        "value": "await storeUpload(req.file)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "publicUrl",
        "value": "`/api/public/files/${id}`"
      },
      {
        "name": "record",
        "value": "await queryOne(\"SELECT * FROM files WHERE id"
      },
      {
        "name": "existing",
        "value": "await queryOne(\"SELECT * FROM files WHERE id"
      },
      {
        "name": "inGallery",
        "value": "await queryOne('SELECT 1 FROM gallery_items WHERE file_id"
      },
      {
        "name": "saved",
        "value": "await storeUpload(req.file)"
      },
      {
        "name": "existing",
        "value": "await queryOne(\"SELECT * FROM files WHERE id"
      },
      {
        "name": "inUse",
        "value": "await queryOne('SELECT count(*)::int AS count FROM gallery_items WHERE file_id"
      },
      {
        "name": "superAdmin",
        "value": "isSuperAdmin(req.user)"
      },
      {
        "name": "sql",
        "value": "`SELECT users.id, member_id, email, name, role, status, permissions, must_change_password,"
      },
      {
        "name": "items",
        "value": "(await queryRows(sql)).map((row)"
      },
      {
        "name": "input",
        "value": "userCreateSchema.parse(req.body)"
      },
      {
        "name": "superAdmin",
        "value": "isSuperAdmin(req.user)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "passwordHash",
        "value": "await hashPassword(input.password || input.name)"
      },
      {
        "name": "input",
        "value": "userSchema.parse(req.body)"
      },
      {
        "name": "existing",
        "value": "await queryOne('SELECT * FROM users WHERE id"
      },
      {
        "name": "superAdmin",
        "value": "isSuperAdmin(req.user)"
      },
      {
        "name": "existingPermissions",
        "value": "json(existing.permissions, [])"
      },
      {
        "name": "changesAdminAuthority",
        "value": "existing.role"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "input",
        "value": "temporaryPasswordSchema.parse(req.body)"
      },
      {
        "name": "existing",
        "value": "await queryOne('SELECT id, member_id, role FROM users WHERE id"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "passwordHash",
        "value": "await hashPassword(input.temporaryPassword)"
      },
      {
        "name": "existing",
        "value": "await queryOne('SELECT role, member_id, permissions FROM users WHERE id"
      },
      {
        "name": "items",
        "value": "(await queryRows('SELECT * FROM settings ORDER BY key')).map((row)"
      },
      {
        "name": "input",
        "value": "settingSchema.parse(req.body)"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "rows",
        "value": "await queryRows(\"SELECT role, status, permissions FROM users WHERE role"
      }
    ]
  },
  {
    "path": "server/routes/analytics.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "r",
        "value": "analyticsFilters.safeParse(req.query)"
      },
      {
        "name": "f",
        "value": "filters(req,res)"
      },
      {
        "name": "f",
        "value": "filters(req,res)"
      },
      {
        "name": "f",
        "value": "filters(req,res)"
      },
      {
        "name": "d",
        "value": "(await buildAnalytics(f)),assessment"
      },
      {
        "name": "f",
        "value": "filters(req,res)"
      },
      {
        "name": "d",
        "value": "(await buildAnalytics(f)),student"
      },
      {
        "name": "f",
        "value": "filters(req,res)"
      },
      {
        "name": "report",
        "value": "reportData((await buildAnalytics(f)),type,req.query.id,f)"
      },
      {
        "name": "count",
        "value": "report.sheets.reduce((n,s)"
      },
      {
        "name": "buffer",
        "value": "await (format"
      }
    ]
  },
  {
    "path": "server/routes/assessments.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "uuid",
        "value": "()"
      },
      {
        "name": "error",
        "value": "(res,message,status"
      },
      {
        "name": "manage",
        "value": "(req,res,next)"
      },
      {
        "name": "grade",
        "value": "(req,res,next)"
      },
      {
        "name": "release",
        "value": "(req,res,next)"
      },
      {
        "name": "adminRead",
        "value": "(req,res,next)"
      },
      {
        "name": "studentOnly",
        "value": "(req,res,next)"
      },
      {
        "name": "adminOnly",
        "value": "(req,res,next)"
      },
      {
        "name": "text",
        "value": "(max"
      },
      {
        "name": "optionalText",
        "value": "(max"
      },
      {
        "name": "bankSchema",
        "value": "z.object({"
      },
      {
        "name": "dateField",
        "value": "z.string().nullable().default(null).refine(value"
      },
      {
        "name": "assessmentSchema",
        "value": "z.object({"
      },
      {
        "name": "result",
        "value": "schema.safeParse(body)"
      },
      {
        "name": "options",
        "value": "json(row.options_json,[]),storedIds"
      },
      {
        "name": "optionIds",
        "value": "storedIds.length"
      },
      {
        "name": "result",
        "value": "{ id:row.id,sourceQuestionId:row.source_question_id||row.sourceQuestionId||row.id,kind:kindOf(row),prompt:row.prompt,options,optionIds,"
      },
      {
        "name": "correctOptions",
        "value": "json(row.correct_options_json||'[]',[])"
      },
      {
        "name": "options",
        "value": "json(question.options_json,[]),ids"
      },
      {
        "name": "originalOptions",
        "value": "json(question.options_json,[]),originalIds"
      },
      {
        "name": "order",
        "value": "originalOptions.map((_,index)"
      },
      {
        "name": "j",
        "value": "crypto.randomInt(i+1)"
      },
      {
        "name": "optionIds",
        "value": "order.map(index"
      },
      {
        "name": "correctOptionId",
        "value": "question.correct_option"
      },
      {
        "name": "correctOptionIds",
        "value": "json(question.correct_options_json||'[]',[]).map(index"
      },
      {
        "name": "snapshot",
        "value": "json(row.snapshot_json,{})"
      },
      {
        "name": "bank",
        "value": "(await getBank(input.bankId))"
      },
      {
        "name": "all",
        "value": "(await statement(\"SELECT * FROM assessment_bank_questions WHERE bank_id"
      },
      {
        "name": "selectedPool",
        "value": "input.questionIds.length?input.questionIds.map(id"
      },
      {
        "name": "target",
        "value": "{EASY:input.easyCount,MEDIUM:input.mediumCount,HARD:input.hardCount}"
      },
      {
        "name": "available",
        "value": "selectedPool.filter(q"
      },
      {
        "name": "perDifficulty",
        "value": "{}"
      },
      {
        "name": "points",
        "value": "selectedPool.filter(q"
      },
      {
        "name": "expected",
        "value": "Object.keys(target).reduce((sum,level)"
      },
      {
        "name": "selected",
        "value": "input.questionIds.length ? selectedPool : Object.keys(target).flatMap(level"
      },
      {
        "name": "sum",
        "value": "selected.reduce((acc,q)"
      },
      {
        "name": "sum",
        "value": "selected.reduce((acc,q)"
      },
      {
        "name": "each",
        "value": "assignedPoints(input,selected[0]||{})"
      },
      {
        "name": "sum",
        "value": "selected.reduce((acc,q)"
      },
      {
        "name": "upload",
        "value": "multer({"
      },
      {
        "name": "items",
        "value": "(await statement('SELECT b.*, (SELECT count(*) FROM assessment_bank_questions q WHERE q.bank_id"
      },
      {
        "name": "input",
        "value": "parse(bankSchema,req.body,res)"
      },
      {
        "name": "id",
        "value": "uuid(),time"
      },
      {
        "name": "input",
        "value": "parse(bankSchema,req.body,res)"
      },
      {
        "name": "filter",
        "value": "parse(z.object({search:optionalText(200),difficulty:z.enum(['EASY','MEDIUM','HARD']).optional(),reviewStatus:z.enum(['pending','approved','rejected','archived']).optional(),subject:optionalText(120),topic:optionalText(120),page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25)}),req.query,res)"
      },
      {
        "name": "clauses",
        "value": "['bank_id"
      },
      {
        "name": "q",
        "value": "'%'+filter.search+'%'"
      },
      {
        "name": "where",
        "value": "clauses.join(' AND '),total"
      },
      {
        "name": "items",
        "value": "(await statement(`SELECT * FROM assessment_bank_questions WHERE ${where} ORDER BY created_at DESC,id LIMIT ? OFFSET ?`).all(...values,filter.pageSize,(filter.page-1)*filter.pageSize))"
      },
      {
        "name": "items",
        "value": "await statement(\"SELECT * FROM assessment_bank_questions WHERE bank_id"
      },
      {
        "name": "counts",
        "value": "{EASY:0,MEDIUM:0,HARD:0}"
      },
      {
        "name": "rows",
        "value": "await statement('SELECT id,prompt FROM assessment_bank_questions WHERE bank_id"
      },
      {
        "name": "normalized",
        "value": "normalizeAnswer(prompt)"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "id",
        "value": "uuid(),time"
      },
      {
        "name": "input",
        "value": "parse(questionSchema,req.body,res)"
      },
      {
        "name": "input",
        "value": "parse(questionSchema,req.body,res)"
      },
      {
        "name": "old",
        "value": "(await statement('SELECT * FROM assessment_bank_questions WHERE id"
      },
      {
        "name": "oldOptions",
        "value": "json(old.options_json,[]),oldIds"
      },
      {
        "name": "optionIds",
        "value": "(input.options||[]).map(value"
      },
      {
        "name": "version",
        "value": "Number(old.version||1)+1,time"
      },
      {
        "name": "result",
        "value": "(await statement(\"UPDATE assessment_bank_questions SET kind"
      },
      {
        "name": "old",
        "value": "(await statement('SELECT review_status,version FROM assessment_bank_questions WHERE id"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "input",
        "value": "parse(z.object({questionIds:z.array(z.string().min(1)).min(1).max(500),decision:z.enum(['approved','rejected']),reason:optionalText(1000)}),req.body,res)"
      },
      {
        "name": "rows",
        "value": "await statement(`SELECT id,review_status,version FROM assessment_bank_questions WHERE id IN (${input.questionIds.map(()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "input",
        "value": "parse(z.object({decision:z.enum(['approved','rejected']),reason:optionalText(1000)}),req.body,res)"
      },
      {
        "name": "q",
        "value": "await statement('SELECT id,review_status,version FROM assessment_bank_questions WHERE bank_id"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "q",
        "value": "await statement('SELECT id,review_status,version FROM assessment_bank_questions WHERE bank_id"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "q",
        "value": "await statement('SELECT * FROM assessment_bank_questions WHERE bank_id"
      },
      {
        "name": "raw",
        "value": "row.getCell(index).value"
      },
      {
        "name": "text",
        "value": "buffer.toString('utf8').replace(/^\\uFEFF/,'')"
      },
      {
        "name": "rows",
        "value": "[[]]"
      },
      {
        "name": "c",
        "value": "text[i]"
      },
      {
        "name": "tokens",
        "value": "String(raw||'').split(/["
      },
      {
        "name": "indexOf",
        "value": "token"
      },
      {
        "name": "upper",
        "value": "token.toUpperCase()"
      },
      {
        "name": "value",
        "value": "String(raw||'').trim().toLowerCase()"
      },
      {
        "name": "type",
        "value": "String(raw.type||'').trim().toLowerCase().replace(/[\\s-]+/g,'_')"
      },
      {
        "name": "difficulty",
        "value": "String(raw.difficulty||'').trim().toUpperCase()"
      },
      {
        "name": "kind",
        "value": "questionTypes.includes(type)?type:null"
      },
      {
        "name": "options",
        "value": "[raw.optiona||'',raw.optionb||'',raw.optionc||'',raw.optiond||'']"
      },
      {
        "name": "answer",
        "value": "correctIndexes(raw.correctanswer,kind,options)"
      },
      {
        "name": "headings",
        "value": "{}"
      },
      {
        "name": "key",
        "value": "normalizeHeading(value)"
      },
      {
        "name": "required",
        "value": "['question','type','difficulty','points','optiona','optionb','optionc','optiond','correctanswer']"
      },
      {
        "name": "items",
        "value": "[],issues"
      },
      {
        "name": "rowNumber",
        "value": "i+1,row"
      },
      {
        "name": "candidate",
        "value": "workbookCandidate(raw,rowNumber),result"
      },
      {
        "name": "book",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "sheet",
        "value": "book.worksheets[0]"
      },
      {
        "name": "rows",
        "value": "[]"
      },
      {
        "name": "row",
        "value": "sheet.getRow(number),values"
      },
      {
        "name": "extension",
        "value": "req.file.originalname.toLowerCase().endsWith('.csv')?'.csv':'.xlsx'"
      },
      {
        "name": "known",
        "value": "new Set((await statement(\"SELECT prompt FROM assessment_bank_questions WHERE bank_id"
      },
      {
        "name": "duplicateRows",
        "value": "new Set()"
      },
      {
        "name": "key",
        "value": "normalizeAnswer(question.prompt)"
      },
      {
        "name": "validItems",
        "value": "items.filter(item"
      },
      {
        "name": "summary",
        "value": "{total,valid:validItems.length,invalid:issues.length,duplicates:duplicateRows.size,difficultyCounts,issues}"
      },
      {
        "name": "workbook",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "sheet",
        "value": "workbook.addWorksheet('Questions')"
      },
      {
        "name": "buffer",
        "value": "await workbook.xlsx.writeBuffer()"
      },
      {
        "name": "input",
        "value": "parse(z.object({identifiers:z.array(z.string().trim().min(1).max(160)).min(1).max(10000)}),req.body,res)"
      },
      {
        "name": "directory",
        "value": "await students(),active"
      },
      {
        "name": "ids",
        "value": "[],seen"
      },
      {
        "name": "token",
        "value": "original.trim(),student"
      },
      {
        "name": "extension",
        "value": "req.file.originalname.toLowerCase().endsWith('.csv')?'.csv':'.xlsx'"
      },
      {
        "name": "workbook",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "sheet",
        "value": "workbook.worksheets[0]"
      },
      {
        "name": "row",
        "value": "sheet.getRow(i),values"
      },
      {
        "name": "header",
        "value": "rows[0]?.map(normalizeHeading)||[],column"
      },
      {
        "name": "start",
        "value": "column>"
      },
      {
        "name": "value",
        "value": "String(rows[i]?.[index]||'').trim()"
      },
      {
        "name": "directory",
        "value": "await students(),active"
      },
      {
        "name": "studentIds",
        "value": "[],unknown"
      },
      {
        "name": "student",
        "value": "lookup.get(identifier.toLowerCase())"
      },
      {
        "name": "input",
        "value": "parse(z.object({name:text(100),batch:optionalText(60),studentIds:z.array(z.string()).min(1).max(10000)}),req.body,res)"
      },
      {
        "name": "a",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "reviewFilterSchema",
        "value": "z.object({search:optionalText(200),department:optionalText(120),year:optionalText(2),assessment:optionalText(100),status:optionalText(50),format:z.enum(['xlsx','csv','pdf']).optional()})"
      },
      {
        "name": "filters",
        "value": "parse(reviewFilterSchema,req.query,res)"
      },
      {
        "name": "filters",
        "value": "parse(reviewFilterSchema,req.query,res)"
      },
      {
        "name": "rows",
        "value": "(await reviewOverview(filters)).rows"
      },
      {
        "name": "format",
        "value": "filters.format||'xlsx'"
      },
      {
        "name": "headers",
        "value": "['Student name','Student ID','Register number','Assessment','Department','Batch','Section','Academic year','Attempt','Status','Maximum marks','Marks obtained','Percentage','Submission date','Evaluation status']"
      },
      {
        "name": "csvCell",
        "value": "value"
      },
      {
        "name": "content",
        "value": "[headers,...rows.map(row"
      },
      {
        "name": "doc",
        "value": "new PDFDocument({margin:36,size:'A4',layout:'landscape'}),chunks"
      },
      {
        "name": "done",
        "value": "new Promise((resolve,reject)"
      },
      {
        "name": "file",
        "value": "await exportReview(rows)"
      },
      {
        "name": "student",
        "value": "(await statement(\"SELECT u.id,u.name,u.member_id,p.department,p.academic_year FROM users u LEFT JOIN student_profiles p ON p.user_id"
      },
      {
        "name": "items",
        "value": "(await statement('SELECT a.*,b.title bank_title,b.academic_year bank_year,b.batch bank_batch,(SELECT count(*) FROM assessment_attempts t WHERE t.assessment_id"
      },
      {
        "name": "row",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "questions",
        "value": "(await statement('SELECT * FROM assessment_questions WHERE assessment_id"
      },
      {
        "name": "input",
        "value": "parse(assessmentSchema,req.body,res)"
      },
      {
        "name": "old",
        "value": "isUpdate ? (await getAssessment(req.params.id)) : null"
      },
      {
        "name": "assignment",
        "value": "input.assignment || (old?assignmentDetails(old):assignmentSchema.parse({}))"
      },
      {
        "name": "id",
        "value": "old?.id || uuid(),time"
      },
      {
        "name": "values",
        "value": "[input.title,input.description,input.instructions,input.kind"
      },
      {
        "name": "input",
        "value": "parse(assessmentSchema,req.body,res)"
      },
      {
        "name": "pool",
        "value": "await selectedQuestions(input)"
      },
      {
        "name": "items",
        "value": "questions.map((question,position)"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "input",
        "value": "{ bankId:assessment.bank_id,kind:assessment.assessment_type||assessment.kind,questionCount:assessment.question_count,"
      },
      {
        "name": "distribution",
        "value": "input.easyCount+input.mediumCount+input.hardCount"
      },
      {
        "name": "selected",
        "value": "assessment.status"
      },
      {
        "name": "frozen",
        "value": "await statement('SELECT difficulty,points FROM assessment_questions WHERE assessment_id"
      },
      {
        "name": "points",
        "value": "frozen.filter(q"
      },
      {
        "name": "marks",
        "value": "input.selectionMode"
      },
      {
        "name": "assignment",
        "value": "assignmentDetails(assessment)"
      },
      {
        "name": "points",
        "value": "assignedPoints(input,question)"
      },
      {
        "name": "optionIds",
        "value": "questionOptionIds(question)"
      },
      {
        "name": "correctOptionId",
        "value": "question.correct_option"
      },
      {
        "name": "correctOptionIds",
        "value": "json(question.correct_options_json||'[]',[]).map(i"
      },
      {
        "name": "active",
        "value": "(await students()).filter(s"
      },
      {
        "name": "a",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "id",
        "value": "uuid(),time"
      },
      {
        "name": "snapshot",
        "value": "(await statement('SELECT * FROM assessment_questions WHERE assessment_id"
      },
      {
        "name": "copied",
        "value": "await addQuestion(bankId,{...questionRow(q),points:q.points},req.user.id,'approved')"
      },
      {
        "name": "oldOverrides",
        "value": "json(a.question_mark_overrides,{}),questionMarkOverrides"
      },
      {
        "name": "a",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "a",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "pending",
        "value": "await statement(\"SELECT count(*) count FROM assessment_attempts WHERE assessment_id"
      },
      {
        "name": "assessment",
        "value": "await getAssessment(req.params.id)"
      },
      {
        "name": "assessment",
        "value": "await getAssessment(req.params.id)"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "items",
        "value": "(await statement('SELECT t.*,u.member_id,u.name FROM assessment_attempts t JOIN users u ON u.id"
      },
      {
        "name": "attempt",
        "value": "(await statement('SELECT * FROM assessment_attempts WHERE id"
      },
      {
        "name": "settled",
        "value": "(await maybeExpire(attempt)),assessment"
      },
      {
        "name": "student",
        "value": "(await statement('SELECT u.id,u.name,u.member_id,p.department,p.academic_year,p.batch,p.section,p.team FROM users u LEFT JOIN student_profiles p ON p.user_id"
      },
      {
        "name": "questions",
        "value": "(await reviewQuestions(settled))"
      },
      {
        "name": "history",
        "value": "(await statement('SELECT h.id,h.action,h.version,h.reason,h.created_at,u.name actor FROM assessment_evaluation_history h LEFT JOIN users u ON u.id"
      },
      {
        "name": "difficultyPerformance",
        "value": "Object.fromEntries(['EASY','MEDIUM','HARD'].map(level"
      },
      {
        "name": "group",
        "value": "questions.filter(q"
      },
      {
        "name": "format",
        "value": "String(req.query.format||'xlsx').toLowerCase()"
      },
      {
        "name": "attempt",
        "value": "await statement('SELECT * FROM assessment_attempts WHERE id"
      },
      {
        "name": "assessment",
        "value": "await getAssessment(attempt.assessment_id),student"
      },
      {
        "name": "questions",
        "value": "await reviewQuestions(attempt),headers"
      },
      {
        "name": "rows",
        "value": "questions.map(q"
      },
      {
        "name": "correct",
        "value": "['mcq','true_false'].includes(q.question_type)?(q.correct_option"
      },
      {
        "name": "selected",
        "value": "['mcq','true_false'].includes(q.question_type)?(q.selected_option"
      },
      {
        "name": "quote",
        "value": "value"
      },
      {
        "name": "doc",
        "value": "new PDFDocument({margin:42,size:'A4'}),chunks"
      },
      {
        "name": "done",
        "value": "new Promise((resolve,reject)"
      },
      {
        "name": "q",
        "value": "questions[index],optionLines"
      },
      {
        "name": "workbook",
        "value": "new ExcelJS.Workbook(),sheet"
      },
      {
        "name": "file",
        "value": "Buffer.from(await workbook.xlsx.writeBuffer())"
      },
      {
        "name": "t",
        "value": "(await statement(\"SELECT * FROM assessment_attempts WHERE id"
      },
      {
        "name": "a",
        "value": "(await getAssessment(t.assessment_id)),input"
      },
      {
        "name": "evaluation",
        "value": "await saveEvaluation(t,a,input,req.user.id)"
      },
      {
        "name": "pending",
        "value": "await statement(\"SELECT count(*) count FROM assessment_attempts WHERE assessment_id"
      },
      {
        "name": "attempt",
        "value": "(await statement('SELECT * FROM assessment_attempts WHERE id"
      },
      {
        "name": "q",
        "value": "(await statement('SELECT * FROM assessment_questions WHERE id"
      },
      {
        "name": "input",
        "value": "parse(z.object({ points:z.number().min(0).max(q.points).refine(v"
      },
      {
        "name": "previous",
        "value": "await statement('SELECT awarded_points FROM assessment_answers WHERE attempt_id"
      },
      {
        "name": "before",
        "value": "(await evaluationState(attempt))"
      },
      {
        "name": "pending",
        "value": "(await statement(\"SELECT count(*) count FROM assessment_questions q LEFT JOIN assessment_answers a ON a.question_id"
      },
      {
        "name": "score",
        "value": "(await statement('SELECT greatest(0,coalesce(sum(awarded_points-deducted_points),0)) score FROM assessment_answers WHERE attempt_id"
      },
      {
        "name": "completed",
        "value": "pending?null:now()"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "a",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "input",
        "value": "parse(z.object({reason:text(1000)}),req.body,res)"
      },
      {
        "name": "time",
        "value": "Date.now()"
      },
      {
        "name": "result",
        "value": "[...values]"
      },
      {
        "name": "j",
        "value": "crypto.randomInt(i+1)"
      },
      {
        "name": "current",
        "value": "await statement('SELECT id FROM assessment_attempt_questions WHERE attempt_id"
      },
      {
        "name": "pool",
        "value": "await statement('SELECT * FROM assessment_questions WHERE assessment_id"
      },
      {
        "name": "available",
        "value": "shuffle(pool.filter(q"
      },
      {
        "name": "question",
        "value": "selected[position],snapshot"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(attempt.assessment_id))"
      },
      {
        "name": "questions",
        "value": "(await statement('SELECT * FROM assessment_attempt_questions WHERE attempt_id"
      },
      {
        "name": "answers",
        "value": "(await statement('SELECT * FROM assessment_answers WHERE attempt_id"
      },
      {
        "name": "answerByQuestion",
        "value": "new Map(answers.map(answer"
      },
      {
        "name": "answer",
        "value": "answerByQuestion.get(q.id)"
      },
      {
        "name": "appliedDeduction",
        "value": "assessment.negative_marking_enabled?deducted:0"
      },
      {
        "name": "completed",
        "value": "hasCoding?null:now()"
      },
      {
        "name": "snapshot",
        "value": "await evaluationState(final),time"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(attempt.assessment_id))"
      },
      {
        "name": "deadline",
        "value": "Math.min(Date.parse(attempt.expires_at),assessment.end_at?Date.parse(assessment.end_at):Infinity)"
      },
      {
        "name": "due",
        "value": "(await statement(\"SELECT t.* FROM assessment_attempts t JOIN assessments a ON a.id"
      },
      {
        "name": "submitted",
        "value": "attempt.status"
      },
      {
        "name": "published",
        "value": "submitted&&Boolean(attempt.results_available_at||assessment.results_published_at),snapshot"
      },
      {
        "name": "attempts",
        "value": "await statement('SELECT * FROM assessment_attempts WHERE assessment_id"
      },
      {
        "name": "penalties",
        "value": "(await statement('SELECT count(*) count,coalesce(max(negative_points),0) maximum FROM assessment_questions WHERE assessment_id"
      },
      {
        "name": "attempts",
        "value": "(await mapSequential(await statement('SELECT * FROM assessment_attempts WHERE assessment_id"
      },
      {
        "name": "latest",
        "value": "attempts[0]||null"
      },
      {
        "name": "rows",
        "value": "(await statement(\"SELECT * FROM assessments WHERE status IN ('published','closed','archived') ORDER BY created_at DESC\").all())"
      },
      {
        "name": "items",
        "value": "(await mapSequential(await filterSequential(rows,async a"
      },
      {
        "name": "a",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "attempt",
        "value": "(await transaction(async ()"
      },
      {
        "name": "existing",
        "value": "(await statement('SELECT * FROM assessment_attempts WHERE assessment_id"
      },
      {
        "name": "active",
        "value": "(await findSequential(existing,async item"
      },
      {
        "name": "start",
        "value": "Date.now()"
      },
      {
        "name": "expiry",
        "value": "Math.min(start + assessment.duration_minutes*60000,assessment.end_at ? Date.parse(assessment.end_at) : Infinity)"
      },
      {
        "name": "newAttempt",
        "value": "{ id:uuid(),assessment_id:assessment.id,attempt_number:existing.length+1 }"
      },
      {
        "name": "created",
        "value": "(await statement('SELECT * FROM assessment_attempts WHERE id"
      },
      {
        "name": "attempt",
        "value": "(await statement('SELECT * FROM assessment_attempts WHERE id"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(attempt.assessment_id))"
      },
      {
        "name": "settled",
        "value": "(await maybeExpire(attempt))"
      },
      {
        "name": "owned",
        "value": "(await ownedAttempt(req,res))"
      },
      {
        "name": "owned",
        "value": "(await ownedAttempt(req,res))"
      },
      {
        "name": "rows",
        "value": "(await reviewQuestions(attempt)),snapshot"
      },
      {
        "name": "rules",
        "value": "json(assessment.result_visibility_rules,{}),score"
      },
      {
        "name": "mark",
        "value": "marks.get(q.id),result"
      },
      {
        "name": "owned",
        "value": "(await ownedAttempt(req,res))"
      },
      {
        "name": "released",
        "value": "Boolean(attempt.results_available_at||assessment.results_published_at)"
      },
      {
        "name": "assigned",
        "value": "(await statement('SELECT * FROM assessment_attempt_questions WHERE attempt_id"
      },
      {
        "name": "questions",
        "value": "assigned.map(attemptQuestionRow)"
      },
      {
        "name": "answers",
        "value": "(await statement('SELECT * FROM assessment_answers WHERE attempt_id"
      },
      {
        "name": "visible",
        "value": "questions.map(q"
      },
      {
        "name": "accessible",
        "value": "assessment.allow_backward || (attempt.status"
      },
      {
        "name": "answerMap",
        "value": "answers.filter(answer"
      },
      {
        "name": "answeredPositions",
        "value": "questions.filter(q"
      },
      {
        "name": "answer",
        "value": "answers.find(a"
      },
      {
        "name": "owned",
        "value": "(await ownedAttempt(req,res))"
      },
      {
        "name": "assigned",
        "value": "(await statement('SELECT * FROM assessment_attempt_questions WHERE attempt_id"
      },
      {
        "name": "snapshot",
        "value": "json(assigned.snapshot_json,{}),question"
      },
      {
        "name": "flag",
        "value": "parse(z.object({flaggedForReview:z.boolean().optional()}),req.body,res)"
      },
      {
        "name": "review",
        "value": "flag.flaggedForReview"
      },
      {
        "name": "type",
        "value": "kindOf(question)"
      },
      {
        "name": "data",
        "value": "parse(z.object({ selectedOption:z.number().int().min(0).max(Math.max(0,(snapshot.options||[]).length-1)).nullable() }),req.body,res)"
      },
      {
        "name": "data",
        "value": "parse(z.object({selectedOptions:z.array(z.number().int().min(0).max(Math.max(0,(snapshot.options||[]).length-1))).max(4).refine(v"
      },
      {
        "name": "data",
        "value": "parse(z.object({ codeAnswer:z.string().max(50000) }),req.body,res)"
      },
      {
        "name": "owned",
        "value": "(await ownedAttempt(req,res))"
      },
      {
        "name": "input",
        "value": "parse(z.object({expectedPosition:z.number().int().min(0).max(199).optional()}),req.body||{},res)"
      },
      {
        "name": "nextPosition",
        "value": "attempt.furthest_position+1"
      },
      {
        "name": "owned",
        "value": "(await ownedAttempt(req,res))"
      },
      {
        "name": "final",
        "value": "attempt.status"
      },
      {
        "name": "assessment",
        "value": "(await getAssessment(req.params.id))"
      },
      {
        "name": "attempts",
        "value": "(await mapSequential(await statement('SELECT * FROM assessment_attempts WHERE assessment_id"
      }
    ]
  },
  {
    "path": "server/routes/auth.js",
    "envVars": [
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "dummyPasswordHash",
        "value": "await hashPassword(crypto.randomUUID())"
      },
      {
        "name": "loginLimit",
        "value": "rateLimit({"
      },
      {
        "name": "input",
        "value": "loginSchema.parse(req.body)"
      },
      {
        "name": "normalized",
        "value": "input.identifier.toLowerCase()"
      },
      {
        "name": "matches",
        "value": "await queryRows("
      },
      {
        "name": "user",
        "value": "matches.length"
      },
      {
        "name": "passwordValid",
        "value": "await verifyPassword(input.password, user?.password_hash || dummyPasswordHash)"
      },
      {
        "name": "valid",
        "value": "Boolean("
      },
      {
        "name": "input",
        "value": "changePasswordSchema.parse(req.body)"
      },
      {
        "name": "user",
        "value": "await queryOne('SELECT password_hash FROM users WHERE id"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "passwordHash",
        "value": "await hashPassword(input.newPassword)"
      }
    ]
  },
  {
    "path": "server/routes/community-moderation.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "status",
        "value": "z.enum(['open', 'resolved', 'dismissed', 'all']).default('open').parse(req.query.status)"
      },
      {
        "name": "current",
        "value": "decodeCursor(cursor)"
      },
      {
        "name": "filters",
        "value": "[]"
      },
      {
        "name": "values",
        "value": "[]"
      },
      {
        "name": "c1",
        "value": "values.length - 1"
      },
      {
        "name": "c2",
        "value": "values.length"
      },
      {
        "name": "limitIdx",
        "value": "values.length"
      },
      {
        "name": "rows",
        "value": "await queryRows("
      },
      {
        "name": "items",
        "value": "await Promise.all("
      },
      {
        "name": "target",
        "value": "row.post_id ? await rawPost(row.post_id, req.user.id) : await rawComment(row.comment_id, req.user.id)"
      },
      {
        "name": "last",
        "value": "rows[Math.min(limit, rows.length) - 1]"
      },
      {
        "name": "status",
        "value": "z.enum(['hidden', 'removed']).default('hidden').parse(req.query.status)"
      },
      {
        "name": "current",
        "value": "decodeCursor(cursor)"
      },
      {
        "name": "values",
        "value": "[req.user.id, status]"
      },
      {
        "name": "where",
        "value": "['x.status"
      },
      {
        "name": "c1",
        "value": "values.length - 1"
      },
      {
        "name": "c2",
        "value": "values.length"
      },
      {
        "name": "limitIdx",
        "value": "values.length"
      },
      {
        "name": "rows",
        "value": "await queryRows("
      },
      {
        "name": "last",
        "value": "rows[Math.min(limit, rows.length) - 1]"
      },
      {
        "name": "row",
        "value": "await rawPost(req.params.id, req.user.id)"
      },
      {
        "name": "dtos",
        "value": "await postDtos([row], req.user, { moderation: true })"
      },
      {
        "name": "status",
        "value": "z.enum(['hidden', 'removed']).default('hidden').parse(req.query.status)"
      },
      {
        "name": "current",
        "value": "decodeCursor(cursor)"
      },
      {
        "name": "values",
        "value": "[req.user.id, status]"
      },
      {
        "name": "where",
        "value": "['x.status"
      },
      {
        "name": "c1",
        "value": "values.length - 1"
      },
      {
        "name": "c2",
        "value": "values.length"
      },
      {
        "name": "limitIdx",
        "value": "values.length"
      },
      {
        "name": "rows",
        "value": "await queryRows("
      },
      {
        "name": "last",
        "value": "rows[Math.min(limit, rows.length) - 1]"
      },
      {
        "name": "input",
        "value": "z"
      },
      {
        "name": "report",
        "value": "await tx.queryOne('SELECT * FROM community_reports WHERE id"
      },
      {
        "name": "input",
        "value": "z"
      },
      {
        "name": "target",
        "value": "type"
      },
      {
        "name": "table",
        "value": "type"
      },
      {
        "name": "post",
        "value": "await rawPost(target.post_id, req.user.id, tx.queryOne)"
      },
      {
        "name": "input",
        "value": "reasonSchema.parse(req.body)"
      },
      {
        "name": "post",
        "value": "await rawPost(req.params.id, req.user.id, tx.queryOne)"
      },
      {
        "name": "countRow",
        "value": "await tx.queryOne(\"SELECT count(*)::int AS count FROM community_posts WHERE status"
      },
      {
        "name": "input",
        "value": "reasonSchema.parse(req.body)"
      },
      {
        "name": "post",
        "value": "await rawPost(req.params.id, req.user.id, tx.queryOne)"
      }
    ]
  },
  {
    "path": "server/routes/community.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "actorLimit",
        "value": "(limit, windowMs"
      },
      {
        "name": "writeLimit",
        "value": "actorLimit(30)"
      },
      {
        "name": "voteLimit",
        "value": "actorLimit(100)"
      },
      {
        "name": "reportLimit",
        "value": "actorLimit(8, 10 * 60000)"
      },
      {
        "name": "current",
        "value": "decodeCursor(cursor)"
      },
      {
        "name": "cursorSchema",
        "value": "z.object({"
      },
      {
        "name": "parsed",
        "value": "current ? cursorSchema.safeParse(current) : null"
      },
      {
        "name": "asOf",
        "value": "current?.asOf || now()"
      },
      {
        "name": "values",
        "value": "[req.user.id, asOf]"
      },
      {
        "name": "filters",
        "value": "[\"x.status"
      },
      {
        "name": "idx",
        "value": "values.length"
      },
      {
        "name": "where",
        "value": "filters.join(' AND ').replaceAll('x.', 'p.')"
      },
      {
        "name": "pinned",
        "value": "await queryRows("
      },
      {
        "name": "normalFilters",
        "value": "[...filters, 'x.is_pinned"
      },
      {
        "name": "normalValues",
        "value": "[...values]"
      },
      {
        "name": "c1",
        "value": "normalValues.length - 1"
      },
      {
        "name": "c2",
        "value": "normalValues.length"
      },
      {
        "name": "sIdx",
        "value": "normalValues.length - 2"
      },
      {
        "name": "c1",
        "value": "normalValues.length - 1"
      },
      {
        "name": "c2",
        "value": "normalValues.length"
      },
      {
        "name": "limitIdx",
        "value": "normalValues.length"
      },
      {
        "name": "order",
        "value": "sort"
      },
      {
        "name": "whereClause",
        "value": "normalFilters.join(' AND ').replaceAll('x.', 'p.')"
      },
      {
        "name": "rows",
        "value": "await queryRows("
      },
      {
        "name": "items",
        "value": "rows.slice(0, limit)"
      },
      {
        "name": "last",
        "value": "items.at(-1)"
      },
      {
        "name": "input",
        "value": "postSchema.parse(req.body)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "post",
        "value": "await visiblePost(id, req.user.id)"
      },
      {
        "name": "dtos",
        "value": "await postDtos([post], req.user)"
      },
      {
        "name": "post",
        "value": "await visiblePost(req.params.id, req.user.id)"
      },
      {
        "name": "dtos",
        "value": "await postDtos([post], req.user)"
      },
      {
        "name": "input",
        "value": "postSchema.parse(req.body)"
      },
      {
        "name": "post",
        "value": "await writablePost(req.params.id, req.user.id, tx.queryOne)"
      },
      {
        "name": "post",
        "value": "await visiblePost(req.params.id, req.user.id)"
      },
      {
        "name": "dtos",
        "value": "await postDtos([post], req.user)"
      },
      {
        "name": "post",
        "value": "await writablePost(req.params.id, req.user.id, tx.queryOne)"
      },
      {
        "name": "visibleBranch",
        "value": "`(x.status"
      },
      {
        "name": "parentId",
        "value": "z.string().uuid().optional().parse(req.query.parentId)"
      },
      {
        "name": "current",
        "value": "decodeCursor(cursor)"
      },
      {
        "name": "values",
        "value": "[req.user.id, req.params.id]"
      },
      {
        "name": "filters",
        "value": "['x.post_id"
      },
      {
        "name": "c1",
        "value": "values.length - 1"
      },
      {
        "name": "c2",
        "value": "values.length"
      },
      {
        "name": "limitIdx",
        "value": "values.length"
      },
      {
        "name": "sql",
        "value": "commentSelect.replace("
      },
      {
        "name": "rows",
        "value": "await queryRows(sql + ' WHERE ' + filters.join(' AND ') + ' ORDER BY x.created_at, x.id LIMIT $' + limitIdx, values)"
      },
      {
        "name": "items",
        "value": "rows.slice(0, limit)"
      },
      {
        "name": "last",
        "value": "items.at(-1)"
      },
      {
        "name": "input",
        "value": "commentSchema.parse(req.body)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "event",
        "value": "await withTransaction(async (tx)"
      },
      {
        "name": "post",
        "value": "await writablePost(req.params.id, req.user.id, tx.queryOne)"
      },
      {
        "name": "comment",
        "value": "await queryOne(commentSelect + ' WHERE x.id"
      },
      {
        "name": "input",
        "value": "z.object({ body: z.string().trim().min(1).max(5000) }).strict().parse(req.body)"
      },
      {
        "name": "comment",
        "value": "await writableComment(req.params.id, req.user.id, tx.queryOne)"
      },
      {
        "name": "comment",
        "value": "await writableComment(req.params.id, req.user.id, tx.queryOne)"
      },
      {
        "name": "result",
        "value": "await changeVote(type, req.params.id, req.user, value)"
      },
      {
        "name": "input",
        "value": "z"
      },
      {
        "name": "target",
        "value": "await queryOne('SELECT post_id, status FROM community_comments WHERE id"
      },
      {
        "name": "column",
        "value": "input.targetType"
      },
      {
        "name": "already",
        "value": "await queryOne(`SELECT 1 FROM community_reports WHERE reporter_id"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      }
    ]
  },
  {
    "path": "server/routes/files.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "express.Router()"
      },
      {
        "name": "storageKey",
        "value": "`${category}/${year}/${filename}`"
      },
      {
        "name": "record",
        "value": "await queryOne("
      },
      {
        "name": "isAdmin",
        "value": "req.session.role"
      },
      {
        "name": "isOwner",
        "value": "record.owner_id"
      },
      {
        "name": "record",
        "value": "await queryOne("
      },
      {
        "name": "fakeRecord",
        "value": "{"
      }
    ]
  },
  {
    "path": "server/routes/members.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "record",
        "value": "await queryOne("
      },
      {
        "name": "paginationSchema",
        "value": "z.object({"
      },
      {
        "name": "search",
        "value": "String(req.query.search || '').trim().slice(0, 80)"
      },
      {
        "name": "department",
        "value": "String(req.query.department || '').trim().slice(0, 120)"
      },
      {
        "name": "academicYear",
        "value": "req.query.academicYear ? Number(req.query.academicYear) : null"
      },
      {
        "name": "parsed",
        "value": "paginationSchema.safeParse(req.query)"
      },
      {
        "name": "filters",
        "value": "[\"u.role"
      },
      {
        "name": "values",
        "value": "[]"
      },
      {
        "name": "paramIdx",
        "value": "`$${values.length}`"
      },
      {
        "name": "where",
        "value": "filters.join(' AND ')"
      },
      {
        "name": "countRow",
        "value": "await queryOne("
      },
      {
        "name": "total",
        "value": "Number(countRow?.count) || 0"
      },
      {
        "name": "queryValues",
        "value": "[...values, limit, offset]"
      },
      {
        "name": "limitIdx",
        "value": "`$${queryValues.length - 1}`"
      },
      {
        "name": "offsetIdx",
        "value": "`$${queryValues.length}`"
      },
      {
        "name": "rows",
        "value": "await queryRows("
      },
      {
        "name": "items",
        "value": "await Promise.all("
      },
      {
        "name": "row",
        "value": "await findStudentProfile(req.params.id)"
      },
      {
        "name": "administrator",
        "value": "await queryOne("
      },
      {
        "name": "adminProfile",
        "value": "await profileResponse(administrator)"
      }
    ]
  },
  {
    "path": "server/routes/notifications.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "visible",
        "value": "`(n.recipient_id IS NULL OR n.recipient_id"
      },
      {
        "name": "uuid",
        "value": "z.string().uuid()"
      },
      {
        "name": "changesLimit",
        "value": "rateLimit({windowMs:60000,limit:40,standardHeaders:'draft-8',legacyHeaders:false})"
      },
      {
        "name": "row",
        "value": "await queryOne(`SELECT COUNT(*)::int AS unread FROM notification_events n"
      },
      {
        "name": "schema",
        "value": "z.object({"
      },
      {
        "name": "unreadFilter",
        "value": "unread"
      },
      {
        "name": "entries",
        "value": "await queryRows(`SELECT n.id,n.type,n.title,n.body,n.link,n.created_at,"
      },
      {
        "name": "count",
        "value": "await queryOne(`SELECT COUNT(*)::int AS total,"
      },
      {
        "name": "result",
        "value": "await query(`INSERT INTO notification_reads(user_id,event_id)"
      },
      {
        "name": "id",
        "value": "uuid.parse(req.params.id)"
      },
      {
        "name": "result",
        "value": "await query(`INSERT INTO notification_reads(user_id,event_id)"
      },
      {
        "name": "exists",
        "value": "await queryOne(`SELECT n.id FROM notification_events n WHERE n.id"
      },
      {
        "name": "input",
        "value": "z.object({"
      }
    ]
  },
  {
    "path": "server/routes/public.js",
    "envVars": [
      "MEDIA_FALLBACK_BASE_URL"
    ],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "siteVideos",
        "value": "new Set(["
      },
      {
        "name": "filters",
        "value": "[\"status"
      },
      {
        "name": "values",
        "value": "[approvedSourceIds]"
      },
      {
        "name": "rows",
        "value": "await queryRows("
      },
      {
        "name": "items",
        "value": "await queryRows("
      },
      {
        "name": "categories",
        "value": "await queryRows('SELECT * FROM gallery_categories ORDER BY name')"
      },
      {
        "name": "rows",
        "value": "await queryRows('SELECT key, value FROM settings WHERE is_public"
      },
      {
        "name": "name",
        "value": "String(req.params.name || '')"
      },
      {
        "name": "url",
        "value": "await getStoredObjectUrl(`site-videos/${name}`, 3600)"
      },
      {
        "name": "fallbackBase",
        "value": "String(process.env.MEDIA_FALLBACK_BASE_URL || '').replace(/\\/$/, '')"
      },
      {
        "name": "upstream",
        "value": "await fetch(`${fallbackBase}/${name}`, {"
      },
      {
        "name": "value",
        "value": "upstream.headers.get(header)"
      },
      {
        "name": "record",
        "value": "await queryOne(\"SELECT * FROM files WHERE id"
      }
    ]
  },
  {
    "path": "server/routes/students.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "upload",
        "value": "multer({"
      },
      {
        "name": "allowed",
        "value": "profileImageMimeTypes.has(file.mimetype)"
      },
      {
        "name": "row",
        "value": "await findStudentProfile(req.user.id)"
      },
      {
        "name": "input",
        "value": "studentProfileSchema.parse(req.body)"
      },
      {
        "name": "updated",
        "value": "await findStudentProfile(req.user.id)"
      },
      {
        "name": "verified",
        "value": "verifyProfileImage(req.file)"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "old",
        "value": "await queryOne("
      },
      {
        "name": "old",
        "value": "await queryOne("
      }
    ]
  },
  {
    "path": "server/scripts/backup-database.js",
    "envVars": [
      "DATABASE_URL",
      "BACKUP_DIRECTORY",
      "MIGRATION_BACKUP_DIR",
      "BACKUP_RETAIN_COUNT"
    ],
    "constants": [
      {
        "name": "DATABASE_URL",
        "value": "process.env.DATABASE_URL"
      },
      {
        "name": "backupDir",
        "value": "path.resolve("
      },
      {
        "name": "stamp",
        "value": "new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)"
      },
      {
        "name": "suffix",
        "value": "crypto.randomBytes(4).toString('hex')"
      },
      {
        "name": "backupFile",
        "value": "path.join(backupDir, `pg-backup-${stamp}-${suffix}.sql`)"
      },
      {
        "name": "stat",
        "value": "fs.statSync(backupFile)"
      },
      {
        "name": "checksum",
        "value": "crypto"
      },
      {
        "name": "checksumFile",
        "value": "backupFile + '.sha256'"
      },
      {
        "name": "report",
        "value": "{"
      },
      {
        "name": "retainCount",
        "value": "Number(process.env.BACKUP_RETAIN_COUNT || 30)"
      },
      {
        "name": "allBackups",
        "value": "fs.readdirSync(backupDir)"
      },
      {
        "name": "toDelete",
        "value": "allBackups.slice(retainCount)"
      },
      {
        "name": "full",
        "value": "path.join(backupDir, file)"
      },
      {
        "name": "checksumFull",
        "value": "full + '.sha256'"
      }
    ]
  },
  {
    "path": "server/scripts/backup-restore-pg.js",
    "envVars": [
      "PG_BACKUP_DIR",
      "NODE_ENV",
      "ALLOW_PRODUCTION_RESTORE",
      "NODE_ENV",
      "ALLOW_PRODUCTION_RESTORE"
    ],
    "constants": [
      {
        "name": "here",
        "value": "path.dirname(fileURLToPath(import.meta.url))"
      },
      {
        "name": "serverDir",
        "value": "path.resolve(here, '..')"
      },
      {
        "name": "defaultBackupDir",
        "value": "path.resolve(process.env.PG_BACKUP_DIR || path.join(serverDir, 'data', 'backups', 'pg'))"
      },
      {
        "name": "ORDERED_TABLES",
        "value": "["
      },
      {
        "name": "timestamp",
        "value": "new Date().toISOString().replace(/[:.]/g, '-')"
      },
      {
        "name": "filename",
        "value": "`pg-backup-${timestamp}.json`"
      },
      {
        "name": "filePath",
        "value": "path.join(targetDir, filename)"
      },
      {
        "name": "backupData",
        "value": "{"
      },
      {
        "name": "actual",
        "value": "(await tx.query(\"SELECT table_name FROM information_schema.tables WHERE table_schema"
      },
      {
        "name": "rows",
        "value": "(await tx.query(`SELECT * FROM ${table}${table"
      },
      {
        "name": "rawJson",
        "value": "JSON.stringify(backupData, null, 2)"
      },
      {
        "name": "checksum",
        "value": "crypto.createHash('sha256').update(rawJson).digest('hex')"
      },
      {
        "name": "envelope",
        "value": "{"
      },
      {
        "name": "rawContent",
        "value": "fs.readFileSync(filePath, 'utf8')"
      },
      {
        "name": "envelope",
        "value": "JSON.parse(rawContent)"
      },
      {
        "name": "dataToHash",
        "value": "{"
      },
      {
        "name": "computedChecksum",
        "value": "crypto.createHash('sha256').update(JSON.stringify(dataToHash, null, 2)).digest('hex')"
      },
      {
        "name": "reversedTables",
        "value": "[...ORDERED_TABLES].reverse()"
      },
      {
        "name": "restoreReport",
        "value": "{}"
      },
      {
        "name": "truncateList",
        "value": "ORDERED_TABLES.join(', ')"
      },
      {
        "name": "rows",
        "value": "table"
      },
      {
        "name": "columns",
        "value": "Object.keys(rows[0])"
      },
      {
        "name": "colNames",
        "value": "columns.join(', ')"
      },
      {
        "name": "placeholders",
        "value": "columns.map((_, i)"
      },
      {
        "name": "values",
        "value": "columns.map(col"
      },
      {
        "name": "val",
        "value": "row[col]"
      },
      {
        "name": "timestamp",
        "value": "new Date().toISOString().replace(/[:.]/g, '-')"
      },
      {
        "name": "mediaBackupDir",
        "value": "path.join(targetDir, `media-backup-${timestamp}`)"
      },
      {
        "name": "files",
        "value": "fs.readdirSync(uploadDir, { withFileTypes: true })"
      },
      {
        "name": "manifest",
        "value": "{}"
      },
      {
        "name": "srcPath",
        "value": "path.join(uploadDir, entry.name)"
      },
      {
        "name": "destPath",
        "value": "path.join(mediaBackupDir, entry.name)"
      },
      {
        "name": "content",
        "value": "fs.readFileSync(srcPath)"
      },
      {
        "name": "manifestPath",
        "value": "path.join(sourceMediaBackupDir, 'manifest.json')"
      },
      {
        "name": "manifest",
        "value": "JSON.parse(fs.readFileSync(manifestPath, 'utf8'))"
      },
      {
        "name": "srcFile",
        "value": "path.join(sourceMediaBackupDir, filename)"
      },
      {
        "name": "content",
        "value": "fs.readFileSync(srcFile)"
      },
      {
        "name": "actualHash",
        "value": "crypto.createHash('sha256').update(content).digest('hex')"
      }
    ]
  },
  {
    "path": "server/scripts/check-news-feeds.js",
    "envVars": [],
    "constants": [
      {
        "name": "ids",
        "value": "['nasa-technology','nist-information-technology','nist-events']"
      },
      {
        "name": "source",
        "value": "sourceCatalog.find(item"
      },
      {
        "name": "xml",
        "value": "await fetchSource(source)"
      },
      {
        "name": "items",
        "value": "parseFeed(xml)"
      },
      {
        "name": "categories",
        "value": "{}"
      },
      {
        "name": "rejected",
        "value": "{}"
      },
      {
        "name": "publishers",
        "value": "{}"
      },
      {
        "name": "article",
        "value": "normalizeArticle(entry,source)"
      }
    ]
  },
  {
    "path": "server/scripts/collect-news.js",
    "envVars": [
      "NEWS_API_ORIGIN",
      "NEWS_CRON_SECRET"
    ],
    "constants": [
      {
        "name": "origin",
        "value": "process.env.NEWS_API_ORIGIN"
      },
      {
        "name": "secret",
        "value": "process.env.NEWS_CRON_SECRET"
      },
      {
        "name": "url",
        "value": "new URL(origin)"
      },
      {
        "name": "response",
        "value": "await fetch(new URL('/api/internal/news/collect',url),{"
      },
      {
        "name": "result",
        "value": "await response.json()"
      }
    ]
  },
  {
    "path": "server/scripts/migrate-sqlite-to-pg.js",
    "envVars": [
      "DATABASE_PATH"
    ],
    "constants": [
      {
        "name": "here",
        "value": "path.dirname(fileURLToPath(import.meta.url))"
      },
      {
        "name": "projectRoot",
        "value": "path.resolve(here, '../..')"
      },
      {
        "name": "defaultSqlitePath",
        "value": "process.env.DATABASE_PATH || path.join(projectRoot, 'server/data/ai-club-member-platform.db')"
      },
      {
        "name": "isDryRun",
        "value": "process.argv.includes('--dry-run')"
      },
      {
        "name": "tmpSnapshot",
        "value": "path.join(os.tmpdir(), `sqlite-snapshot-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.db`)"
      },
      {
        "name": "srcDb",
        "value": "new Database(defaultSqlitePath, { readonly: true })"
      },
      {
        "name": "snapshotDb",
        "value": "new Database(tmpSnapshot, { readonly: true })"
      },
      {
        "name": "migrationSequence",
        "value": "["
      },
      {
        "name": "report",
        "value": "[]"
      },
      {
        "name": "hasTable",
        "value": "snapshotDb.prepare(\"SELECT 1 FROM sqlite_master WHERE type"
      },
      {
        "name": "rows",
        "value": "snapshotDb.prepare(`SELECT * FROM \"${table}\"`).all()"
      },
      {
        "name": "sqliteCount",
        "value": "rows.length"
      },
      {
        "name": "transformed",
        "value": "transform(rawRow)"
      },
      {
        "name": "columns",
        "value": "Object.keys(transformed)"
      },
      {
        "name": "placeholders",
        "value": "columns.map((_, i)"
      },
      {
        "name": "values",
        "value": "Object.values(transformed)"
      },
      {
        "name": "queryText",
        "value": "`"
      },
      {
        "name": "countRes",
        "value": "await pool.query(`SELECT count(*)::int AS count FROM \"${table}\"`)"
      }
    ]
  },
  {
    "path": "server/scripts/migrate.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/scripts/phase2-preview.js",
    "envVars": [
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "projectRoot",
        "value": "path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')"
      },
      {
        "name": "dataRoot",
        "value": "path.join(projectRoot,'.phase2-data','preview')"
      },
      {
        "name": "marker",
        "value": "db.prepare(\"SELECT value FROM settings WHERE key"
      },
      {
        "name": "count",
        "value": "db.prepare('SELECT count(*) count FROM users').get().count"
      },
      {
        "name": "password",
        "value": "'Community-QA-2026!'"
      },
      {
        "name": "addPost",
        "value": "(author,title,body,tag,pinned"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID(),time"
      },
      {
        "name": "project",
        "value": "addPost('qa-student','QA DEMO · A small vision experiment, from notebook to prototype','I put together a small image-classification prototype to explore how model choices affect results.\\n\\nWhat would you measure first: accuracy, latency, or how the model behaves on unfamiliar examples? These images are generated QA fixtures.','Projects',false,65)"
      },
      {
        "name": "svg",
        "value": "Buffer.from(`<svg width"
      },
      {
        "name": "image",
        "value": "await sharp(svg).webp().toBuffer(),thumbnail"
      },
      {
        "name": "stored",
        "value": "await storeUpload({buffer,mimetype:'image/webp',originalname:'qa-synthetic.webp'},{prefix:'community-private',extension:'.webp'})"
      },
      {
        "name": "attached",
        "value": "db.prepare('SELECT media_id FROM community_post_attachments WHERE post_id"
      },
      {
        "name": "rootComment",
        "value": "crypto.randomUUID(),reply"
      },
      {
        "name": "insert",
        "value": "db.prepare(\"INSERT INTO assessment_bank_questions(id,bank_id,kind,prompt,options_json,correct_option,points,created_at,updated_at) VALUES(?,?,'mcq',?,?,0,1,?,?)\")"
      },
      {
        "name": "app",
        "value": "createApp(),apiServer"
      },
      {
        "name": "vite",
        "value": "await createServer({configFile:'vite.config.js',mode:'development',"
      },
      {
        "name": "cleanup",
        "value": "setInterval(()"
      }
    ]
  },
  {
    "path": "server/scripts/portable-demo.js",
    "envVars": [
      "DEMO_ADMIN_IDENTIFIER",
      "DEMO_STUDENT_IDENTIFIER",
      "DEMO_ADMIN_EMAIL",
      "DEMO_STUDENT_EMAIL",
      "DEMO_ADMIN_PASSWORD",
      "DEMO_STUDENT_PASSWORD",
      "NODE_ENV",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "ADMIN_BOOTSTRAP_ID",
      "ADMIN_BOOTSTRAP_EMAIL",
      "ADMIN_BOOTSTRAP_PASSWORD"
    ],
    "constants": [
      {
        "name": "root",
        "value": "path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')"
      },
      {
        "name": "setupOnly",
        "value": "process.argv.includes('--setup-only')"
      },
      {
        "name": "credentialFile",
        "value": "path.join(root,'server','data','qa-demo-credentials.json')"
      },
      {
        "name": "adminIdentifier",
        "value": "process.env.DEMO_ADMIN_IDENTIFIER||storedCredentials.adminIdentifier||'DEMO-ADMIN'"
      },
      {
        "name": "studentIdentifier",
        "value": "process.env.DEMO_STUDENT_IDENTIFIER||storedCredentials.studentIdentifier||'DEMO-STUDENT'"
      },
      {
        "name": "adminEmail",
        "value": "process.env.DEMO_ADMIN_EMAIL||storedCredentials.adminEmail||"
      },
      {
        "name": "studentEmail",
        "value": "process.env.DEMO_STUDENT_EMAIL||storedCredentials.studentEmail||"
      },
      {
        "name": "adminPassword",
        "value": "process.env.DEMO_ADMIN_PASSWORD||storedCredentials.adminPassword"
      },
      {
        "name": "studentPassword",
        "value": "process.env.DEMO_STUDENT_PASSWORD||storedCredentials.studentPassword"
      },
      {
        "name": "dataDir",
        "value": "path.join(root,'server','data','portable-demo-postgres')"
      },
      {
        "name": "database",
        "value": "await PGlite.create({dataDir})"
      },
      {
        "name": "bridge",
        "value": "new PGLiteSocketServer({db:database,host:'127.0.0.1',port:0,maxConnections:15})"
      },
      {
        "name": "connectionUrl",
        "value": "new URL('postgresql://'+bridge.getServerConn()+'/aiclub_portable_demo')"
      },
      {
        "name": "connection",
        "value": "connectionUrl.href"
      },
      {
        "name": "pool",
        "value": "new pg.Pool({connectionString:connection,max:1})"
      },
      {
        "name": "admin",
        "value": "(await pool.query('SELECT id FROM users WHERE member_id"
      },
      {
        "name": "student",
        "value": "(await pool.query('SELECT id FROM users WHERE member_id"
      },
      {
        "name": "bankId",
        "value": "'20000000-0000-4000-8000-000000000010'"
      },
      {
        "name": "assessmentId",
        "value": "'20000000-0000-4000-8000-000000000020'"
      },
      {
        "name": "sample",
        "value": "["
      },
      {
        "name": "snapshotId",
        "value": "'20000000-0000-4000-8000-'+String(30+position).padStart(12,'0')"
      },
      {
        "name": "app",
        "value": "createApp()"
      },
      {
        "name": "server",
        "value": "app.listen(3003,'127.0.0.1',()"
      }
    ]
  },
  {
    "path": "server/scripts/qa-browser-smoke.js",
    "envVars": [
      "QA_WEB_BASE",
      "QA_ADMIN_IDENTIFIER",
      "QA_STUDENT_IDENTIFIER",
      "DEMO_STUDENT_PASSWORD",
      "CHROME_PATH",
      "DEMO_ADMIN_PASSWORD",
      "CHROME_PATH"
    ],
    "constants": [
      {
        "name": "root",
        "value": "path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')"
      },
      {
        "name": "webBase",
        "value": "process.env.QA_WEB_BASE || 'http://127.0.0.1:5175'"
      },
      {
        "name": "screenshotDir",
        "value": "path.join(root, 'docs', 'qa-evidence', 'screenshots')"
      },
      {
        "name": "reportFile",
        "value": "path.join(root, 'docs', 'qa-evidence', 'browser-results.json')"
      },
      {
        "name": "credentialFile",
        "value": "path.join(root, 'server', 'data', 'qa-demo-credentials.json')"
      },
      {
        "name": "adminIdentifier",
        "value": "process.env.QA_ADMIN_IDENTIFIER || storedCredentials.adminIdentifier || 'DEMO-ADMIN'"
      },
      {
        "name": "studentIdentifier",
        "value": "process.env.QA_STUDENT_IDENTIFIER || storedCredentials.studentIdentifier || 'DEMO-STUDENT'"
      },
      {
        "name": "studentPassword",
        "value": "process.env.DEMO_STUDENT_PASSWORD || storedCredentials.studentPassword"
      },
      {
        "name": "viewportSizes",
        "value": "["
      },
      {
        "name": "results",
        "value": "[]"
      },
      {
        "name": "responsive",
        "value": "[]"
      },
      {
        "name": "browserErrors",
        "value": "[]"
      },
      {
        "name": "screenshots",
        "value": "[]"
      },
      {
        "name": "viewports",
        "value": "viewportSizes.map(([width, height])"
      },
      {
        "name": "check",
        "value": "(name, passed, detail"
      },
      {
        "name": "csrf",
        "value": "document.cookie.split('"
      },
      {
        "name": "headers",
        "value": "{ 'Content-Type': 'application/json' }"
      },
      {
        "name": "response",
        "value": "await fetch(url, {"
      },
      {
        "name": "data",
        "value": "response.status"
      },
      {
        "name": "endTime",
        "value": "animation.effect?.getComputedTiming().endTime"
      },
      {
        "name": "pathNow",
        "value": "new URL(page.url()).pathname"
      },
      {
        "name": "reached",
        "value": "route.expectedPath ? pathNow.startsWith(route.expectedPath) : pathNow"
      },
      {
        "name": "layout",
        "value": "await page.evaluate(()"
      },
      {
        "name": "horizontalOverflow",
        "value": "layout.documentWidth > layout.width + 1"
      },
      {
        "name": "filename",
        "value": "`${role}-${route.name}-${viewport.width}x${viewport.height}.jpg`"
      },
      {
        "name": "target",
        "value": "path.join(screenshotDir, filename)"
      },
      {
        "name": "browser",
        "value": "await chromium.launch({"
      },
      {
        "name": "guest",
        "value": "await browser.newContext({ viewport: { width: 1366, height: 768 } })"
      },
      {
        "name": "guestPage",
        "value": "await guest.newPage()"
      },
      {
        "name": "unauthenticatedApi",
        "value": "await api(guestPage, 'GET', '/api/admin/overview')"
      },
      {
        "name": "identifier",
        "value": "guestPage.locator('#portal-identifier')"
      },
      {
        "name": "password",
        "value": "guestPage.locator('#portal-password')"
      },
      {
        "name": "adminContext",
        "value": "await browser.newContext({ viewport: { width: 1366, height: 768 } })"
      },
      {
        "name": "adminPage",
        "value": "await adminContext.newPage()"
      },
      {
        "name": "changedPassword",
        "value": "crypto.randomBytes(32).toString('base64url')"
      },
      {
        "name": "overview",
        "value": "await api(adminPage, 'GET', '/api/admin/overview')"
      },
      {
        "name": "users",
        "value": "await api(adminPage, 'GET', '/api/admin/users')"
      },
      {
        "name": "assessments",
        "value": "await api(adminPage, 'GET', '/api/assessments/admin')"
      },
      {
        "name": "moderation",
        "value": "await api(adminPage, 'GET', '/api/admin/community/posts')"
      },
      {
        "name": "analytics",
        "value": "await api(adminPage, 'GET', '/api/analytics/')"
      },
      {
        "name": "memberId",
        "value": "`QA-${Date.now()}`"
      },
      {
        "name": "created",
        "value": "await api(adminPage, 'POST', '/api/admin/users', {"
      },
      {
        "name": "updated",
        "value": "await api(adminPage, 'PUT', `/api/admin/users/${created.data.id}`, {"
      },
      {
        "name": "deleted",
        "value": "await api(adminPage, 'DELETE', `/api/admin/users/${created.data.id}`)"
      },
      {
        "name": "studentContext",
        "value": "await browser.newContext({ viewport: { width: 1366, height: 768 } })"
      },
      {
        "name": "studentPage",
        "value": "await studentContext.newPage()"
      },
      {
        "name": "profile",
        "value": "await api(studentPage, 'GET', '/api/students/me/profile')"
      },
      {
        "name": "assessmentList",
        "value": "await api(studentPage, 'GET', '/api/assessments/student')"
      },
      {
        "name": "community",
        "value": "await api(studentPage, 'GET', '/api/community/posts')"
      },
      {
        "name": "directory",
        "value": "await api(studentPage, 'GET', '/api/members')"
      },
      {
        "name": "sampleAssessment",
        "value": "assessmentList.data?.items?.find(item"
      },
      {
        "name": "start",
        "value": "await api(studentPage, 'POST', `/api/assessments/student/${sampleAssessment.id}/start`, {})"
      },
      {
        "name": "attemptId",
        "value": "start.data?.attempt?.id"
      },
      {
        "name": "attempt",
        "value": "await api(studentPage, 'GET', `/api/assessments/student/attempts/${attemptId}`)"
      },
      {
        "name": "questionId",
        "value": "attempt.data?.questions?.[0]?.id"
      },
      {
        "name": "answer",
        "value": "await api(studentPage, 'PUT', `/api/assessments/student/attempts/${attemptId}/answers/${questionId}`, { selectedOption: 0 })"
      },
      {
        "name": "submitted",
        "value": "await api(studentPage, 'POST', `/api/assessments/student/attempts/${attemptId}/submit`, {})"
      },
      {
        "name": "logout",
        "value": "await api(studentPage, 'POST', '/api/auth/logout', {})"
      },
      {
        "name": "expired",
        "value": "await api(studentPage, 'GET', '/api/auth/me')"
      },
      {
        "name": "report",
        "value": "{"
      }
    ]
  },
  {
    "path": "server/scripts/render-preflight.js",
    "envVars": [
      "NODE_ENV",
      "AI_CLUB_DEMO_MODE",
      "DATABASE_PATH",
      "AI_CLUB_PREVIEW_MODE",
      "AI_CLUB_PREVIEW_BOOTSTRAP",
      "AI_CLUB_PREVIEW_MODE",
      "AI_CLUB_PREVIEW_BOOTSTRAP"
    ],
    "constants": [
      {
        "name": "value",
        "value": "String(process.env[name] || '').trim()"
      },
      {
        "name": "rawUrl",
        "value": "requireValue('DATABASE_URL')"
      },
      {
        "name": "expectedHost",
        "value": "requireValue('RENDER_EXPECTED_DB_HOST')"
      },
      {
        "name": "previewMode",
        "value": "process.env.AI_CLUB_PREVIEW_MODE"
      },
      {
        "name": "s3Endpoint",
        "value": "requireValue('S3_ENDPOINT')"
      },
      {
        "name": "memberId",
        "value": "requireValue('BOOTSTRAP_ADMIN_ID')"
      },
      {
        "name": "email",
        "value": "requireValue('BOOTSTRAP_ADMIN_EMAIL')"
      },
      {
        "name": "admin",
        "value": "await pool.query("
      },
      {
        "name": "content",
        "value": "await pool.query('SELECT COUNT(*)::int AS n FROM content_entries')"
      },
      {
        "name": "message",
        "value": "error instanceof PreflightError"
      },
      {
        "name": "reason",
        "value": "String(error?.code || error?.cause?.code || 'NO_ERROR_CODE').slice(0,64)"
      },
      {
        "name": "type",
        "value": "String(error?.name || 'Error').slice(0,64)"
      }
    ]
  },
  {
    "path": "server/scripts/run-browser-acceptance.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/scripts/run-isolated-suite.js",
    "envVars": [],
    "constants": [
      {
        "name": "testTargets",
        "value": "process.argv.slice(2)"
      },
      {
        "name": "target",
        "value": "path.join(directory, entry.name)"
      },
      {
        "name": "database",
        "value": "await PGlite.create()"
      },
      {
        "name": "bridge",
        "value": "new PGLiteSocketServer({db:database,host:'127.0.0.1',port:0,maxConnections:12})"
      },
      {
        "name": "connectionUrl",
        "value": "new URL('postgresql://'+bridge.getServerConn()+'/aiclub_ephemeral')"
      },
      {
        "name": "connection",
        "value": "connectionUrl.href"
      },
      {
        "name": "pool",
        "value": "new pg.Pool({connectionString:connection,max:1})"
      },
      {
        "name": "child",
        "value": "spawn(process.execPath,['--test','--test-concurrency"
      }
    ]
  },
  {
    "path": "server/scripts/setup-demo.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/scripts/verify-assessments-ui.js",
    "envVars": [
      "NODE_ENV",
      "DATABASE_PATH",
      "MIGRATION_BACKUP_DIR",
      "ALLOWED_ORIGINS"
    ],
    "constants": [
      {
        "name": "temporary",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-assessment-ui-'))"
      },
      {
        "name": "password",
        "value": "'Assessment-UI-QA-42!'"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "output",
        "value": "path.resolve('docs','phase4-assessment-evidence')"
      },
      {
        "name": "issues",
        "value": "[]"
      },
      {
        "name": "apiUrl",
        "value": "'http://127.0.0.1:'+apiServer.address().port"
      },
      {
        "name": "context",
        "value": "await browser.newContext({viewport:{width:1440,height:900}})"
      },
      {
        "name": "page",
        "value": "await context.newPage()"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:5176'"
      },
      {
        "name": "overflow",
        "value": "await page.evaluate(()"
      }
    ]
  },
  {
    "path": "server/scripts/verify-demo-signins.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "server/scripts/verify-live-e2e.js",
    "envVars": [],
    "constants": [
      {
        "name": "API_BASE",
        "value": "'http://127.0.0.1:3002'"
      },
      {
        "name": "idx",
        "value": "pair.indexOf('"
      },
      {
        "name": "k",
        "value": "pair.slice(0, idx)"
      },
      {
        "name": "v",
        "value": "pair.slice(idx + 1)"
      },
      {
        "name": "res",
        "value": "await fetch(`${API_BASE}/api/auth/csrf`, {"
      },
      {
        "name": "body",
        "value": "await res.json()"
      },
      {
        "name": "headers",
        "value": "{ cookie: this.cookieHeader(), origin: 'http://localhost:5174' }"
      },
      {
        "name": "res",
        "value": "await fetch(`${API_BASE}${route}`, {"
      },
      {
        "name": "contentType",
        "value": "res.headers.get('content-type') || ''"
      },
      {
        "name": "data",
        "value": "res.status"
      },
      {
        "name": "admin",
        "value": "new Client()"
      },
      {
        "name": "adminLogin",
        "value": "await admin.request('/api/auth/login', {"
      },
      {
        "name": "student",
        "value": "new Client()"
      },
      {
        "name": "studentLogin",
        "value": "await student.request('/api/auth/login', {"
      },
      {
        "name": "bankRes",
        "value": "await admin.request('/api/assessments/admin/banks', {"
      },
      {
        "name": "bankId",
        "value": "bankRes.data.id"
      },
      {
        "name": "qRes1",
        "value": "await admin.request(`/api/assessments/admin/banks/${bankId}/questions`, {"
      },
      {
        "name": "qRes2",
        "value": "await admin.request(`/api/assessments/admin/banks/${bankId}/questions`, {"
      },
      {
        "name": "assessRes",
        "value": "await admin.request('/api/assessments/admin', {"
      },
      {
        "name": "assessmentId",
        "value": "assessRes.data.id"
      },
      {
        "name": "pubRes",
        "value": "await admin.request(`/api/assessments/admin/${assessmentId}/publish`, {"
      },
      {
        "name": "postRes",
        "value": "await student.request('/api/community/posts', {"
      },
      {
        "name": "postId",
        "value": "postRes.data.post.id"
      },
      {
        "name": "voteRes",
        "value": "await student.request(`/api/community/posts/${postId}/vote`, {"
      },
      {
        "name": "commentRes",
        "value": "await admin.request(`/api/community/posts/${postId}/comments`, {"
      },
      {
        "name": "pinRes",
        "value": "await admin.request(`/api/admin/community/posts/${postId}/pin`, {"
      },
      {
        "name": "lockRes",
        "value": "await admin.request(`/api/admin/community/posts/${postId}/moderate`, {"
      },
      {
        "name": "feedRes",
        "value": "await student.request('/api/community/posts?sort"
      },
      {
        "name": "foundPinned",
        "value": "feedRes.data.pinned.find(p"
      }
    ]
  },
  {
    "path": "server/scripts/verify-persistence.js",
    "envVars": [
      "DATABASE_URL"
    ],
    "constants": [
      {
        "name": "pool",
        "value": "new pg.Pool({ connectionString: process.env.DATABASE_URL })"
      }
    ]
  },
  {
    "path": "server/scripts/verify-pg-live.js",
    "envVars": [],
    "constants": [
      {
        "name": "tables",
        "value": "await query(`"
      },
      {
        "name": "triggers",
        "value": "await query(`"
      },
      {
        "name": "indexes",
        "value": "await query(`"
      }
    ]
  },
  {
    "path": "server/seed.js",
    "envVars": [
      "NODE_ENV",
      "ADMIN_BOOTSTRAP_PASSWORD",
      "BOOTSTRAP_ADMIN_PASSWORD",
      "BOOTSTRAP_STUDENT_PASSWORD",
      "ADMIN_BOOTSTRAP_ID",
      "BOOTSTRAP_ADMIN_ID",
      "ADMIN_BOOTSTRAP_EMAIL",
      "BOOTSTRAP_ADMIN_EMAIL",
      "BOOTSTRAP_ADMIN_NAME",
      "BOOTSTRAP_STUDENT_ID",
      "BOOTSTRAP_STUDENT_EMAIL",
      "BOOTSTRAP_STUDENT_NAME"
    ],
    "constants": [
      {
        "name": "normalizedId",
        "value": "memberId.toLowerCase()"
      },
      {
        "name": "normalizedEmail",
        "value": "email ? email.toLowerCase() : null"
      },
      {
        "name": "matches",
        "value": "await tx.queryRows("
      },
      {
        "name": "existing",
        "value": "matches[0]"
      },
      {
        "name": "compatible",
        "value": "matches.length"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "entries",
        "value": "["
      },
      {
        "name": "existing",
        "value": "await queryOne("
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "values",
        "value": "{"
      },
      {
        "name": "adminPassword",
        "value": "process.env.ADMIN_BOOTSTRAP_PASSWORD || process.env.BOOTSTRAP_ADMIN_PASSWORD || ''"
      },
      {
        "name": "studentPassword",
        "value": "process.env.BOOTSTRAP_STUDENT_PASSWORD || ''"
      },
      {
        "name": "adminId",
        "value": "await ensureUser({"
      }
    ]
  },
  {
    "path": "server/storage.js",
    "envVars": [
      "STORAGE_ROOT",
      "NODE_ENV",
      "UPLOAD_DIR"
    ],
    "constants": [
      {
        "name": "STORAGE_ROOT",
        "value": "process.env.STORAGE_ROOT"
      },
      {
        "name": "SUBDIRS",
        "value": "['images', 'profiles', 'events', 'gallery', 'news', 'documents', 'certificates', 'uploads']"
      },
      {
        "name": "legacyUploadDir",
        "value": "process.env.UPLOAD_DIR || path.join('./server', 'member-platform-uploads')"
      },
      {
        "name": "storageMode",
        "value": "'local-disk'"
      },
      {
        "name": "ALLOWED_MIME_TYPES",
        "value": "new Set(["
      },
      {
        "name": "IMAGE_SIGNATURES",
        "value": "["
      },
      {
        "name": "clean",
        "value": "String(prefix || 'uploads').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32)"
      },
      {
        "name": "target",
        "value": "path.resolve(STORAGE_ROOT, storageKey)"
      },
      {
        "name": "relative",
        "value": "path.relative(STORAGE_ROOT, target)"
      },
      {
        "name": "target",
        "value": "path.resolve(legacyUploadDir, storageKey)"
      },
      {
        "name": "relative",
        "value": "path.relative(path.resolve(legacyUploadDir), target)"
      },
      {
        "name": "sig",
        "value": "IMAGE_SIGNATURES.find(s"
      },
      {
        "name": "mime",
        "value": "file.mimetype || ''"
      },
      {
        "name": "category",
        "value": "safeCategory(prefix)"
      },
      {
        "name": "ext",
        "value": "extension || extensionFor(file.originalname) || '.bin'"
      },
      {
        "name": "year_month",
        "value": "new Date().toISOString().slice(0, 7)"
      },
      {
        "name": "uid",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "storedName",
        "value": "`${Date.now()}-${uid}${ext}`"
      },
      {
        "name": "relativeKey",
        "value": "path.join(category, year_month, storedName)"
      },
      {
        "name": "absoluteDir",
        "value": "path.join(STORAGE_ROOT, category, year_month)"
      },
      {
        "name": "finalPath",
        "value": "path.join(absoluteDir, storedName)"
      },
      {
        "name": "tmpPath",
        "value": "finalPath + '.tmp'"
      },
      {
        "name": "target",
        "value": "resolveStoragePath(record.storage_key)"
      },
      {
        "name": "target",
        "value": "resolveLegacyPath(record.storage_key)"
      },
      {
        "name": "full",
        "value": "path.join(dir, entry.name)"
      },
      {
        "name": "keys",
        "value": "[]"
      },
      {
        "name": "name",
        "value": "entry.name"
      },
      {
        "name": "rel",
        "value": "relative ? `${relative}/${name}` : name"
      }
    ]
  },
  {
    "path": "server/student-import.js",
    "envVars": [],
    "constants": [
      {
        "name": "router",
        "value": "Router()"
      },
      {
        "name": "manage",
        "value": "requirePermission(PERMISSIONS.MANAGE_STUDENTS)"
      },
      {
        "name": "upload",
        "value": "multer({storage:multer.memoryStorage(),limits:{fileSize:2*1024*1024,files:1}})"
      },
      {
        "name": "headers",
        "value": "['Student Name','Register Number','Email ID','Department','Academic Year']"
      },
      {
        "name": "aliases",
        "value": "[['studentname','name','fullname'],['registernumber','rollnumber','registerrollnumber','regno','rollno','userid','memberid'],['emailid','email','emailaddress'],['department','dept'],['academicyear','year']]"
      },
      {
        "name": "key",
        "value": "value"
      },
      {
        "name": "cell",
        "value": "(row,index)"
      },
      {
        "name": "value",
        "value": "row.getCell(index).value"
      },
      {
        "name": "workbook",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "columns",
        "value": "aliases.map(names"
      },
      {
        "name": "matches",
        "value": "[]"
      },
      {
        "name": "items",
        "value": "[],issues"
      },
      {
        "name": "existing",
        "value": "await queryRows('SELECT lower(member_id) member_id, lower(email) email FROM users')"
      },
      {
        "name": "existingIds",
        "value": "new Set(existing.map(u"
      },
      {
        "name": "parsed",
        "value": "userCreateSchema.safeParse({name,memberId,email,role:'student',profile:{department,academicYear:year||null}})"
      },
      {
        "name": "input",
        "value": "parsed.data,id"
      },
      {
        "name": "book",
        "value": "new ExcelJS.Workbook(),sheet"
      },
      {
        "name": "mode",
        "value": "req.params.mode"
      },
      {
        "name": "prepared",
        "value": "[]"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "book",
        "value": "new ExcelJS.Workbook(),sheet"
      },
      {
        "name": "credentialsXlsx",
        "value": "Buffer.from(await book.xlsx.writeBuffer()).toString('base64')"
      }
    ]
  },
  {
    "path": "server/validation.js",
    "envVars": [],
    "constants": [
      {
        "name": "loginSchema",
        "value": "z.object({"
      },
      {
        "name": "changePasswordSchema",
        "value": "z.object({"
      },
      {
        "name": "contentSchema",
        "value": "z.object({"
      },
      {
        "name": "categorySchema",
        "value": "z.object({"
      },
      {
        "name": "gallerySchema",
        "value": "z.object({"
      },
      {
        "name": "optionalEmail",
        "value": "z.union([z.string().trim().email().max(160),z.null()]).optional().default(null)"
      },
      {
        "name": "optionalProfileUrl",
        "value": "(hosts,label)"
      },
      {
        "name": "url",
        "value": "new URL(value)"
      },
      {
        "name": "studentProfileSchema",
        "value": "z.object({"
      },
      {
        "name": "seen",
        "value": "new Set()"
      },
      {
        "name": "key",
        "value": "skill.toLowerCase()"
      },
      {
        "name": "userFields",
        "value": "{"
      },
      {
        "name": "userSchema",
        "value": "z.object({ ...userFields,profile:studentProfileSchema.optional() }).superRefine(requireAdminEmail)"
      },
      {
        "name": "userCreateSchema",
        "value": "z.object({"
      },
      {
        "name": "studentAccountUpdateSchema",
        "value": "z.object({"
      },
      {
        "name": "temporaryPasswordSchema",
        "value": "z.object({"
      },
      {
        "name": "settingSchema",
        "value": "z.object({"
      }
    ]
  },
  {
    "path": "shared/news.js",
    "envVars": [],
    "constants": [
      {
        "name": "NEWS_CATEGORIES",
        "value": "['AI News','Technology News','Hackathons','Events and Opportunities']"
      },
      {
        "name": "LEGACY_NEWS_CATEGORIES",
        "value": "['Announcements','Events','Workshops','Achievements']"
      },
      {
        "name": "text",
        "value": "String(value || '').toLowerCase()"
      },
      {
        "name": "exact",
        "value": "[...NEWS_CATEGORIES,...LEGACY_NEWS_CATEGORIES].find(item"
      },
      {
        "name": "url",
        "value": "new URL(value)"
      },
      {
        "name": "host",
        "value": "url.hostname.toLowerCase()"
      },
      {
        "name": "tracking",
        "value": "Array.from(url.searchParams.keys()).filter(key"
      },
      {
        "name": "event",
        "value": "details?.opportunity || {}"
      },
      {
        "name": "deadline",
        "value": "event.registrationDeadline"
      },
      {
        "name": "end",
        "value": "event.endDate || details?.expires_at"
      }
    ]
  },
  {
    "path": "shared/permissions.js",
    "envVars": [],
    "constants": [
      {
        "name": "PERMISSIONS",
        "value": "Object.freeze({"
      },
      {
        "name": "permissions",
        "value": "permissionList(user)"
      },
      {
        "name": "separator",
        "value": "permission.indexOf(':')"
      }
    ]
  },
  {
    "path": "src/App.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "openChat",
        "value": "()"
      },
      {
        "name": "standalone",
        "value": "pathname"
      },
      {
        "name": "canChatInWorkspace",
        "value": "!session?.must_change_password && ("
      },
      {
        "name": "showChat",
        "value": "!standalone || canChatInWorkspace"
      }
    ]
  },
  {
    "path": "src/components/AssessmentStudentSelector.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "emptyAssignment",
        "value": "{mode:'all',studentIds:[],department:'',academicYear:null,section:'',team:'',batch:'',groupIds:[]}"
      },
      {
        "name": "data",
        "value": "value||emptyAssignment"
      },
      {
        "name": "change",
        "value": "(key,v)"
      },
      {
        "name": "r",
        "value": "await api('/api/assessments/admin/assignment-options')"
      },
      {
        "name": "visible",
        "value": "students.filter(s"
      },
      {
        "name": "active",
        "value": "students.filter(s"
      },
      {
        "name": "filtered",
        "value": "active.filter(s"
      },
      {
        "name": "selected",
        "value": "new Set(data.studentIds)"
      },
      {
        "name": "toggle",
        "value": "(id,checked)"
      },
      {
        "name": "form",
        "value": "new FormData()"
      },
      {
        "name": "result",
        "value": "await api('/api/assessments/admin/assignment-options/import',{method:'POST',body:form})"
      }
    ]
  },
  {
    "path": "src/components/CommunityComments.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "query",
        "value": "'/api/community/posts/'+postId+'/comments'+(parentId?'?parentId"
      },
      {
        "name": "controller",
        "value": "new AbortController()"
      },
      {
        "name": "result",
        "value": "await api(query+(parentId?'&':'?')+'cursor"
      },
      {
        "name": "visible",
        "value": "item.status"
      }
    ]
  },
  {
    "path": "src/components/CommunityComponents.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "identity",
        "value": "<><span className"
      },
      {
        "name": "result",
        "value": "await api(`/api/community/${type"
      },
      {
        "name": "path",
        "value": "communityPath(session)"
      },
      {
        "name": "moderation",
        "value": "(name)"
      },
      {
        "name": "endpoint",
        "value": "name"
      },
      {
        "name": "files",
        "value": "[...event.target.files]"
      },
      {
        "name": "body",
        "value": "new FormData()"
      },
      {
        "name": "result",
        "value": "await api('/api/community/uploads',{method:'POST',body})"
      },
      {
        "name": "attachments",
        "value": "[...previous.attachments]"
      },
      {
        "name": "payload",
        "value": "{...form,attachments:form.attachments.map(({id,description})"
      },
      {
        "name": "result",
        "value": "await api('/api/community/posts'+(post?'/'+post.id:''),{method:post?'PATCH':'POST',body:JSON.stringify(payload)})"
      }
    ]
  },
  {
    "path": "src/components/CustomCursor.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "dotRef",
        "value": "useRef(null)"
      },
      {
        "name": "isFinePointer",
        "value": "window.matchMedia('(pointer: fine)').matches"
      },
      {
        "name": "isReduced",
        "value": "window.matchMedia('(prefers-reduced-motion: reduce)').matches"
      },
      {
        "name": "handleMouseMove",
        "value": "(e)"
      },
      {
        "name": "HOT",
        "value": "'a, button, input, textarea, select, label, .gtile, .pcard, .ach-row, .ev-row, .gitem, .chip'"
      },
      {
        "name": "handleMouseOver",
        "value": "(e)"
      },
      {
        "name": "handleMouseOut",
        "value": "(e)"
      },
      {
        "name": "loop",
        "value": "()"
      }
    ]
  },
  {
    "path": "src/components/DashboardSheet.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "dialog",
        "value": "useRef(null)"
      },
      {
        "name": "titleId",
        "value": "useId()"
      },
      {
        "name": "element",
        "value": "dialog.current"
      },
      {
        "name": "previousFocus",
        "value": "returnFocusRef?.current || document.activeElement"
      },
      {
        "name": "previousOverflow",
        "value": "document.body.style.overflow"
      },
      {
        "name": "controls",
        "value": "[...dialog.current.querySelectorAll('a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex"
      },
      {
        "name": "first",
        "value": "controls[0]"
      },
      {
        "name": "last",
        "value": "controls.at(-1)"
      }
    ]
  },
  {
    "path": "src/components/DashboardShell.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "navigation",
        "value": "{"
      },
      {
        "name": "role",
        "value": "session?.role || 'student'"
      },
      {
        "name": "showAssessments",
        "value": "role"
      },
      {
        "name": "navigate",
        "value": "useNavigate()"
      },
      {
        "name": "location",
        "value": "useLocation()"
      },
      {
        "name": "menuTrigger",
        "value": "useRef(null)"
      },
      {
        "name": "desktop",
        "value": "window.matchMedia('(min-width:901px)')"
      },
      {
        "name": "closeOnDesktop",
        "value": "event"
      },
      {
        "name": "sidebarProps",
        "value": "{ role,session,unread,pathname:location.pathname,logout,onNavigate:()"
      },
      {
        "name": "active",
        "value": "pathname"
      }
    ]
  },
  {
    "path": "src/components/Footer.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "year",
        "value": "new Date().getFullYear()"
      }
    ]
  },
  {
    "path": "src/components/HeroIntro.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "copyRef",
        "value": "useRef(null)"
      }
    ]
  },
  {
    "path": "src/components/InnovationCampus.jsx",
    "envVars": [],
    "constants": []
  },
  {
    "path": "src/components/InnovationPortal.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "rootRef",
        "value": "useRef(null)"
      },
      {
        "name": "node",
        "value": "rootRef.current"
      },
      {
        "name": "section",
        "value": "node.closest('.admin-login__visual') || node"
      },
      {
        "name": "media",
        "value": "window.matchMedia('(prefers-reduced-motion: reduce)')"
      },
      {
        "name": "finePointer",
        "value": "window.matchMedia('(pointer: fine)')"
      },
      {
        "name": "move",
        "value": "(event)"
      },
      {
        "name": "r",
        "value": "section.getBoundingClientRect()"
      },
      {
        "name": "x",
        "value": "(event.clientX - r.left) / Math.max(r.width, 1) - .5"
      },
      {
        "name": "y",
        "value": "(event.clientY - r.top) / Math.max(r.height, 1) - .5"
      },
      {
        "name": "reset",
        "value": "()"
      },
      {
        "name": "visibility",
        "value": "()"
      }
    ]
  },
  {
    "path": "src/components/Modal.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "handleKeyDown",
        "value": "(e)"
      },
      {
        "name": "chatQuery",
        "value": "encodeURIComponent(`Tell me more about the ${data.title || 'AI Club activity'}`)"
      }
    ]
  },
  {
    "path": "src/components/Navbar.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "links",
        "value": "[['/', 'Home'], ['/gallery', 'Gallery'], ['/news', 'News'], ['/about', 'About']]"
      },
      {
        "name": "navigate",
        "value": "useNavigate()"
      },
      {
        "name": "home",
        "value": "pathname"
      },
      {
        "name": "headerRef",
        "value": "useRef(null)"
      },
      {
        "name": "accountRef",
        "value": "useRef(null)"
      },
      {
        "name": "previous",
        "value": "document.body.style.overflow"
      },
      {
        "name": "key",
        "value": "e"
      },
      {
        "name": "resize",
        "value": "()"
      },
      {
        "name": "dismiss",
        "value": "event"
      },
      {
        "name": "escape",
        "value": "event"
      },
      {
        "name": "displayName",
        "value": "session?.name?.trim() || session?.member_id || 'Member'"
      },
      {
        "name": "dashboardPath",
        "value": "session ? workspacePath(session) : '/login'"
      }
    ]
  },
  {
    "path": "src/components/NeuralCanvas.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "canvasRef",
        "value": "useRef(null)"
      },
      {
        "name": "containerRef",
        "value": "useRef(null)"
      },
      {
        "name": "cv",
        "value": "canvasRef.current"
      },
      {
        "name": "ctx",
        "value": "cv.getContext('2d')"
      },
      {
        "name": "DPR",
        "value": "Math.min(window.devicePixelRatio || 1, 1.5)"
      },
      {
        "name": "getAccent",
        "value": "()"
      },
      {
        "name": "onThemeChange",
        "value": "()"
      },
      {
        "name": "mouse",
        "value": "{ x: -9000, y: -9000 }"
      },
      {
        "name": "n",
        "value": "parseInt(h.replace('#', ''), 16)"
      },
      {
        "name": "n",
        "value": "Math.min(110, Math.max(40, Math.floor((W * H) / 15000)))"
      },
      {
        "name": "calculatedFps",
        "value": "Math.round((frames * 1000) / (now - fpsT))"
      },
      {
        "name": "dx",
        "value": "nodes[i].x - nodes[j].x"
      },
      {
        "name": "dy",
        "value": "nodes[i].y - nodes[j].y"
      },
      {
        "name": "dx",
        "value": "p.x - mouse.x"
      },
      {
        "name": "dy",
        "value": "p.y - mouse.y"
      },
      {
        "name": "dd",
        "value": "Math.hypot(dx, dy)"
      },
      {
        "name": "a",
        "value": "nodes[i]"
      },
      {
        "name": "b",
        "value": "nodes[j]"
      },
      {
        "name": "dx",
        "value": "a.x - b.x"
      },
      {
        "name": "dy",
        "value": "a.y - b.y"
      },
      {
        "name": "d2",
        "value": "dx * dx + dy * dy"
      },
      {
        "name": "opacity",
        "value": "(1 - Math.sqrt(d2) / 130) * 0.26"
      },
      {
        "name": "parent",
        "value": "cv.parentElement"
      },
      {
        "name": "handleMouseMove",
        "value": "(e)"
      },
      {
        "name": "r",
        "value": "cv.getBoundingClientRect()"
      },
      {
        "name": "handleMouseLeave",
        "value": "()"
      },
      {
        "name": "observer",
        "value": "new IntersectionObserver((entries)"
      },
      {
        "name": "isVisible",
        "value": "entries[0].isIntersecting"
      },
      {
        "name": "handleVisibilityChange",
        "value": "()"
      }
    ]
  },
  {
    "path": "src/components/PortalAuth.jsx",
    "envVars": [],
    "constants": []
  },
  {
    "path": "src/components/Preloader.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "timer",
        "value": "setTimeout(()"
      }
    ]
  },
  {
    "path": "src/components/ProtectedRoute.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "location",
        "value": "useLocation()"
      }
    ]
  },
  {
    "path": "src/components/ScrollVideoStory.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "backgroundVideos",
        "value": "["
      },
      {
        "name": "layerRefs",
        "value": "useRef([])"
      },
      {
        "name": "reducedMotion",
        "value": "window.matchMedia('(prefers-reduced-motion: reduce)').matches"
      },
      {
        "name": "update",
        "value": "()"
      },
      {
        "name": "chapters",
        "value": "chapterRefs.current.filter(Boolean)"
      },
      {
        "name": "scroll",
        "value": "window.scrollY"
      },
      {
        "name": "viewport",
        "value": "window.innerHeight"
      },
      {
        "name": "boundary",
        "value": "chapters[index].offsetTop"
      },
      {
        "name": "start",
        "value": "boundary - viewport * 0.72"
      },
      {
        "name": "end",
        "value": "boundary - viewport * 0.28"
      },
      {
        "name": "opacity",
        "value": "index"
      },
      {
        "name": "video",
        "value": "layer.querySelector('video')"
      },
      {
        "name": "shouldPlay",
        "value": "!reducedMotion && opacity > 0.015"
      },
      {
        "name": "schedule",
        "value": "()"
      },
      {
        "name": "chapterRefs",
        "value": "useRef([])"
      },
      {
        "name": "goToChapter",
        "value": "index"
      },
      {
        "name": "section",
        "value": "chapterRefs.current[index]"
      }
    ]
  },
  {
    "path": "src/components/SiteAnnouncement.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "settings",
        "value": "usePublicSettings()"
      }
    ]
  },
  {
    "path": "src/components/StudentBulkUpload.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "endpoint",
        "value": "'/api/admin/students'"
      },
      {
        "name": "bytes",
        "value": "Uint8Array.from(atob(encoded), c"
      },
      {
        "name": "url",
        "value": "URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))"
      },
      {
        "name": "a",
        "value": "document.createElement('a')"
      },
      {
        "name": "data",
        "value": "new FormData()"
      },
      {
        "name": "result",
        "value": "await api(endpoint+'/import/'+mode,{method:'POST',body:data})"
      }
    ]
  },
  {
    "path": "src/components/TerminalPreview.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "hasStartedRef",
        "value": "useRef(false)"
      },
      {
        "name": "containerRef",
        "value": "useRef(null)"
      },
      {
        "name": "dialog",
        "value": "["
      },
      {
        "name": "isReduced",
        "value": "window.matchMedia('(prefers-reduced-motion: reduce)').matches"
      },
      {
        "name": "observer",
        "value": "new IntersectionObserver((entries)"
      },
      {
        "name": "interval",
        "value": "setInterval(()"
      },
      {
        "name": "item",
        "value": "dialog[currentLineIdx]"
      },
      {
        "name": "sliced",
        "value": "item.text.slice(0, charIdx)"
      },
      {
        "name": "copy",
        "value": "[...prev]"
      }
    ]
  },
  {
    "path": "src/components/useHeroEntrance.js",
    "envVars": [],
    "constants": [
      {
        "name": "elements",
        "value": "[...scopeRef.current.querySelectorAll('.hero-appear')]"
      },
      {
        "name": "finish",
        "value": "element"
      },
      {
        "name": "handlers",
        "value": "elements.map(element"
      },
      {
        "name": "handler",
        "value": "event"
      },
      {
        "name": "animations",
        "value": "element.getAnimations?.() || []"
      }
    ]
  },
  {
    "path": "src/concept/InnerCommon.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "conceptPhotos",
        "value": "["
      }
    ]
  },
  {
    "path": "src/context/AuthContext.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "AuthContext",
        "value": "createContext(null)"
      },
      {
        "name": "data",
        "value": "await api('/api/auth/me')"
      },
      {
        "name": "refreshSession",
        "value": "useCallback(async ()"
      },
      {
        "name": "state",
        "value": "await checkSavedSession()"
      },
      {
        "name": "expireSession",
        "value": "()"
      },
      {
        "name": "signIn",
        "value": "useCallback(async (identifier,password,remember"
      },
      {
        "name": "data",
        "value": "await api('/api/auth/login',{"
      },
      {
        "name": "signOut",
        "value": "useCallback(async ()"
      },
      {
        "name": "changePassword",
        "value": "useCallback(async (currentPassword,newPassword)"
      },
      {
        "name": "user",
        "value": "await refreshSession()"
      },
      {
        "name": "value",
        "value": "useMemo(()"
      },
      {
        "name": "value",
        "value": "useContext(AuthContext)"
      }
    ]
  },
  {
    "path": "src/context/ThemeContext.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "ThemeContext",
        "value": "createContext()"
      },
      {
        "name": "saved",
        "value": "localStorage.getItem('aiclub-theme')"
      },
      {
        "name": "metaTheme",
        "value": "document.querySelector('meta[name"
      },
      {
        "name": "toggleTheme",
        "value": "()"
      },
      {
        "name": "context",
        "value": "useContext(ThemeContext)"
      }
    ]
  },
  {
    "path": "src/data/achievementsData.js",
    "envVars": [],
    "constants": [
      {
        "name": "ACHIEVEMENTS",
        "value": "["
      }
    ]
  },
  {
    "path": "src/data/chatData.js",
    "envVars": [],
    "constants": [
      {
        "name": "SUGGESTIONS",
        "value": "["
      },
      {
        "name": "FALLBACK",
        "value": "\"I can help with AI Club pages, membership, events, achievements, gallery, news, student assessments, and login. I don't have enough verified information to answer that question. For individual account issues, please contact the club administrator.\""
      },
      {
        "name": "link",
        "value": "(href, label, icon"
      },
      {
        "name": "clean",
        "value": "input"
      },
      {
        "name": "matches",
        "value": "(text, pattern)"
      },
      {
        "name": "publicItems",
        "value": "(data, type)"
      },
      {
        "name": "titles",
        "value": "(items, max"
      },
      {
        "name": "latest",
        "value": "values"
      },
      {
        "name": "text",
        "value": "clean(query)"
      },
      {
        "name": "contact",
        "value": "link('/#contact','Contact the AI Club','mail')"
      },
      {
        "name": "items",
        "value": "publicItems(data,'achievement')"
      },
      {
        "name": "detail",
        "value": "items"
      },
      {
        "name": "items",
        "value": "data?.available?.gallery ? data.gallery || [] : null"
      },
      {
        "name": "detail",
        "value": "items"
      },
      {
        "name": "items",
        "value": "publicItems(data,'event')"
      },
      {
        "name": "detail",
        "value": "items"
      },
      {
        "name": "items",
        "value": "publicItems(data,'project')"
      },
      {
        "name": "detail",
        "value": "items"
      },
      {
        "name": "email",
        "value": "data?.available?.settings && typeof data.settings?.['contact.email']"
      }
    ]
  },
  {
    "path": "src/data/eventsData.js",
    "envVars": [],
    "constants": [
      {
        "name": "EVENTS",
        "value": "["
      }
    ]
  },
  {
    "path": "src/data/galleryData.js",
    "envVars": [],
    "constants": [
      {
        "name": "GALLERY",
        "value": "["
      },
      {
        "name": "GALLERY_CATEGORIES",
        "value": "["
      },
      {
        "name": "GALLERY_PREVIEW",
        "value": "["
      }
    ]
  },
  {
    "path": "src/data/projectsData.js",
    "envVars": [],
    "constants": [
      {
        "name": "PROJECTS",
        "value": "["
      }
    ]
  },
  {
    "path": "src/data/statsData.js",
    "envVars": [],
    "constants": [
      {
        "name": "STATS",
        "value": "["
      },
      {
        "name": "MARQUEE_TERMS",
        "value": "["
      }
    ]
  },
  {
    "path": "src/lib/analytics-access.js",
    "envVars": [],
    "constants": [
      {
        "name": "analyticsAllowed",
        "value": "session"
      }
    ]
  },
  {
    "path": "src/lib/api.js",
    "envVars": [],
    "constants": [
      {
        "name": "response",
        "value": "await fetch('/api/auth/csrf', { credentials:'include', cache:'no-store' })"
      },
      {
        "name": "data",
        "value": "await response.json().catch(()"
      },
      {
        "name": "method",
        "value": "String(options.method || 'GET').toUpperCase()"
      },
      {
        "name": "unsafe",
        "value": "['POST','PUT','PATCH','DELETE'].includes(method)"
      },
      {
        "name": "securityHeaders",
        "value": "unsafe ? { 'X-CSRF-Token':await getCsrfToken() } : {}"
      },
      {
        "name": "requestOptions",
        "value": "{"
      },
      {
        "name": "response",
        "value": "await fetch(path, requestOptions)"
      },
      {
        "name": "data",
        "value": "response.status"
      },
      {
        "name": "error",
        "value": "new Error(data?.error || 'The request could not be completed.')"
      },
      {
        "name": "get",
        "value": "path"
      },
      {
        "name": "post",
        "value": "(path, body)"
      },
      {
        "name": "put",
        "value": "(path, body)"
      },
      {
        "name": "del",
        "value": "path"
      }
    ]
  },
  {
    "path": "src/lib/auth-routing.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "src/lib/community.js",
    "envVars": [],
    "constants": [
      {
        "name": "COMMUNITY_TAGS",
        "value": "['AI','ML','Projects','Help','Events','Announcements']"
      }
    ]
  },
  {
    "path": "src/lib/member-directory.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "src/lib/student-assessments.js",
    "envVars": [],
    "constants": [
      {
        "name": "assessmentFilters",
        "value": "["
      },
      {
        "name": "hasCompleted",
        "value": "a"
      },
      {
        "name": "hasResults",
        "value": "a"
      },
      {
        "name": "canStart",
        "value": "a"
      },
      {
        "name": "prettyDate",
        "value": "value"
      },
      {
        "name": "flag",
        "value": "{flaggedForReview:Boolean(value.flaggedForReview)}"
      }
    ]
  },
  {
    "path": "src/lib/useClubKnowledge.js",
    "envVars": [],
    "constants": [
      {
        "name": "initial",
        "value": "{"
      },
      {
        "name": "refresh",
        "value": "async()"
      },
      {
        "name": "calls",
        "value": "["
      },
      {
        "name": "results",
        "value": "await Promise.allSettled(calls.map(async ([,url])"
      },
      {
        "name": "response",
        "value": "await fetch(url,{credentials:'omit'})"
      },
      {
        "name": "next",
        "value": "{"
      },
      {
        "name": "key",
        "value": "calls[i][0],result"
      },
      {
        "name": "onFocus",
        "value": "()"
      },
      {
        "name": "timer",
        "value": "window.setInterval(onFocus,120000)"
      }
    ]
  },
  {
    "path": "src/lib/useCms.js",
    "envVars": [],
    "constants": [
      {
        "name": "params",
        "value": "new URLSearchParams()"
      }
    ]
  },
  {
    "path": "src/lib/useNews.js",
    "envVars": [],
    "constants": [
      {
        "name": "queryKey",
        "value": "JSON.stringify([filter,search,archived])"
      },
      {
        "name": "page",
        "value": "pagination.key"
      },
      {
        "name": "controller",
        "value": "new AbortController()"
      },
      {
        "name": "timer",
        "value": "setTimeout(async()"
      },
      {
        "name": "params",
        "value": "new URLSearchParams({limit:'20',offset:String(page*20),archived:String(archived)})"
      },
      {
        "name": "data",
        "value": "await api('/api/public/news?'+params,{signal:controller.signal})"
      }
    ]
  },
  {
    "path": "src/lib/useNotifications.js",
    "envVars": [],
    "constants": [
      {
        "name": "notifyInboxChanged",
        "value": "()"
      },
      {
        "name": "refresh",
        "value": "useCallback(async ()"
      },
      {
        "name": "result",
        "value": "await api('/api/notifications/unread')"
      },
      {
        "name": "handleVisibility",
        "value": "()"
      },
      {
        "name": "handleChanged",
        "value": "()"
      },
      {
        "name": "initial",
        "value": "window.setTimeout(refresh,0)"
      },
      {
        "name": "timer",
        "value": "window.setInterval(refresh,30000)"
      },
      {
        "name": "raw",
        "value": "item?.link || '/notifications'"
      },
      {
        "name": "postId",
        "value": "raw.slice('/community/posts/'.length)"
      }
    ]
  },
  {
    "path": "src/lib/useStudentAssessments.js",
    "envVars": [],
    "constants": [
      {
        "name": "mounted",
        "value": "useRef(false)"
      },
      {
        "name": "serial",
        "value": "useRef(0)"
      },
      {
        "name": "refresh",
        "value": "useCallback(async ()"
      },
      {
        "name": "request",
        "value": "++serial.current"
      },
      {
        "name": "result",
        "value": "await api('/api/assessments/student')"
      },
      {
        "name": "check",
        "value": "()"
      },
      {
        "name": "timer",
        "value": "setInterval(check,45000)"
      }
    ]
  },
  {
    "path": "src/main.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "url",
        "value": "new URL(window.location.href)"
      }
    ]
  },
  {
    "path": "src/pages/AboutPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "fallbackFaculty",
        "value": "["
      },
      {
        "name": "fallbackTeams",
        "value": "["
      },
      {
        "name": "facultyItems",
        "value": "items.filter(item"
      },
      {
        "name": "teamItems",
        "value": "items.filter(item"
      },
      {
        "name": "projectItems",
        "value": "items.filter(item"
      },
      {
        "name": "faculty",
        "value": "facultyItems.length ? facultyItems.map(item"
      },
      {
        "name": "teams",
        "value": "teamItems.length ? teamItems.map(item"
      },
      {
        "name": "projects",
        "value": "projectItems.length ? projectItems.map(item"
      }
    ]
  },
  {
    "path": "src/pages/AdminAnalyticsPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "base",
        "value": "'/api/analytics',path"
      },
      {
        "name": "number",
        "value": "v"
      },
      {
        "name": "percent",
        "value": "v"
      },
      {
        "name": "blank",
        "value": "{department:'',year:'',batch:'',category:'',from:'',to:'',search:''}"
      },
      {
        "name": "paramsFor",
        "value": "f"
      },
      {
        "name": "urlFor",
        "value": "(route,q)"
      },
      {
        "name": "prettyAction",
        "value": "v"
      },
      {
        "name": "data",
        "value": "snapshot?.route"
      },
      {
        "name": "seq",
        "value": "useRef(0)"
      },
      {
        "name": "load",
        "value": "useCallback(async()"
      },
      {
        "name": "result",
        "value": "await api(route)"
      },
      {
        "name": "t",
        "value": "setInterval(load,30000)"
      },
      {
        "name": "focus",
        "value": "()"
      },
      {
        "name": "visible",
        "value": "rows.filter(r"
      },
      {
        "name": "selected",
        "value": "visible.find(r"
      },
      {
        "name": "data",
        "value": "rows.filter(r"
      },
      {
        "name": "selected",
        "value": "data.find(r"
      },
      {
        "name": "p",
        "value": "new URLSearchParams(query)"
      },
      {
        "name": "r",
        "value": "await fetch(base+'/report/'+type+'/'+format+'?'+p,{credentials:'include',cache:'no-store'})"
      },
      {
        "name": "url",
        "value": "URL.createObjectURL(await r.blob())"
      },
      {
        "name": "link",
        "value": "document.createElement('a')"
      },
      {
        "name": "change",
        "value": "(k,v)"
      },
      {
        "name": "navigate",
        "value": "useNavigate()"
      },
      {
        "name": "link",
        "value": "(kind,id)"
      },
      {
        "name": "filter",
        "value": "(key,value)"
      },
      {
        "name": "s",
        "value": "data?.student,a"
      }
    ]
  },
  {
    "path": "src/pages/AdminAssessmentReviewPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "base",
        "value": "'/api/assessments/admin'"
      },
      {
        "name": "path",
        "value": "'/admin/assessment-review'"
      },
      {
        "name": "statuses",
        "value": "['not_submitted','in_progress','awaiting_evaluation','awaiting_publication','awaiting_republication','published']"
      },
      {
        "name": "label",
        "value": "s"
      },
      {
        "name": "marks",
        "value": "n"
      },
      {
        "name": "allowed",
        "value": "s"
      },
      {
        "name": "seq",
        "value": "useRef(0)"
      },
      {
        "name": "load",
        "value": "useCallback(async()"
      },
      {
        "name": "r",
        "value": "await api(url)"
      },
      {
        "name": "query",
        "value": "params.toString()"
      },
      {
        "name": "canRelease",
        "value": "hasPermission(session,PERMISSIONS.RELEASE_ASSESSMENTS)"
      },
      {
        "name": "selected",
        "value": "data?.assessments.find(a"
      },
      {
        "name": "update",
        "value": "(key,value)"
      },
      {
        "name": "republish",
        "value": "Boolean(selected.resultsPublishedAt)"
      },
      {
        "name": "q",
        "value": "new URLSearchParams(query)"
      },
      {
        "name": "r",
        "value": "await fetch(base+'/review/export?'+q,{credentials:'include',cache:'no-store'})"
      },
      {
        "name": "url",
        "value": "URL.createObjectURL(await r.blob())"
      },
      {
        "name": "a",
        "value": "document.createElement('a')"
      },
      {
        "name": "rows",
        "value": "data?.rows||[],pages"
      },
      {
        "name": "i",
        "value": "reference?q.correctOption:q.selectedOption"
      },
      {
        "name": "manual",
        "value": "['descriptive','coding'].includes(q.kind),short"
      },
      {
        "name": "net",
        "value": "draft.points"
      },
      {
        "name": "selected",
        "value": "q.kind"
      },
      {
        "name": "status",
        "value": "q.responseStatus||'unanswered'"
      },
      {
        "name": "canGrade",
        "value": "hasPermission(session,PERMISSIONS.GRADE_ASSESSMENTS)"
      },
      {
        "name": "warn",
        "value": "e"
      },
      {
        "name": "editable",
        "value": "canGrade&&data?.attempt.status"
      },
      {
        "name": "visibleQuestions",
        "value": "useMemo(()"
      },
      {
        "name": "questions",
        "value": "data.questions.map(q"
      },
      {
        "name": "response",
        "value": "await fetch(base+'/attempts/'+attemptId+'/export?format"
      },
      {
        "name": "url",
        "value": "URL.createObjectURL(await response.blob()),link"
      },
      {
        "name": "preview",
        "value": "data&&data.questions.every(q"
      },
      {
        "name": "back",
        "value": "()"
      },
      {
        "name": "graded",
        "value": "(data?.items||[]).filter(r"
      },
      {
        "name": "average",
        "value": "graded.length?graded.reduce((sum,r)"
      },
      {
        "name": "trend",
        "value": "graded.length>1?graded.at(-1).percentage-graded[0].percentage:null"
      }
    ]
  },
  {
    "path": "src/pages/AdminAssessmentsPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "blankBank",
        "value": "{ title:'',description:'',academicYear:'',batch:'' }"
      },
      {
        "name": "blankQuestion",
        "value": "{ kind:'mcq',prompt:'',options:['','','',''],correctOption:0,correctOptions:[],modelAnswer:'',points:1,negativePoints:0,language:'',externalUrl:'',subject:'',topic:'',difficulty:'MEDIUM',explanation:'' }"
      },
      {
        "name": "types",
        "value": "[['mcq','MCQ'],['multiple_select','Multiple select'],['true_false','True / False'],['short_answer','Short answer'],['descriptive','Descriptive'],['coding','Coding']]"
      },
      {
        "name": "blankAssessment",
        "value": "{ title:'',description:'',instructions:'',kind:'mcq',bankId:'',questionCount:1,"
      },
      {
        "name": "time",
        "value": "new Date(value)"
      },
      {
        "name": "canManage",
        "value": "hasPermission(session,PERMISSIONS.MANAGE_ASSESSMENTS)"
      },
      {
        "name": "canRelease",
        "value": "hasPermission(session,PERMISSIONS.RELEASE_ASSESSMENTS)"
      },
      {
        "name": "data",
        "value": "await api('/api/assessments/admin/'+id+'/assigned-students')"
      },
      {
        "name": "update",
        "value": "(setter,key,value)"
      },
      {
        "name": "activeBankData",
        "value": "useMemo(()"
      },
      {
        "name": "filteredAssessments",
        "value": "useMemo(()"
      },
      {
        "name": "matchingQuestions",
        "value": "useMemo(()"
      },
      {
        "name": "chosenQuestions",
        "value": "useMemo(()"
      },
      {
        "name": "calculatedTotal",
        "value": "form.selectionMode"
      },
      {
        "name": "count",
        "value": "Number(form[{EASY:'easyCount',MEDIUM:'mediumCount',HARD:'hardCount'}[level]]||0),representative"
      },
      {
        "name": "per",
        "value": "form.pointsMode"
      },
      {
        "name": "exactDistribution",
        "value": "Number(form.easyCount||0)+Number(form.mediumCount||0)+Number(form.hardCount||0)"
      },
      {
        "name": "load",
        "value": "useCallback(async()"
      },
      {
        "name": "query",
        "value": "new URLSearchParams({...Object.fromEntries(Object.entries(questionFilters).filter(([,value])"
      },
      {
        "name": "result",
        "value": "await api('/api/assessments/admin/banks',{method:'POST',body:JSON.stringify({ ...bank,academicYear:selectBankYear(bank.academicYear) })})"
      },
      {
        "name": "path",
        "value": "'/api/assessments/admin/banks/'+activeBank+'/questions'+(editQuestion?'/'+editQuestion:'')"
      },
      {
        "name": "data",
        "value": "new FormData()"
      },
      {
        "name": "result",
        "value": "await api('/api/assessments/admin/banks/'+activeBank+'/'+(persist?'import':'import-preview'),{ method:'POST',body:data })"
      },
      {
        "name": "response",
        "value": "await fetch('/api/assessments/admin/excel-template',{credentials:'include'})"
      },
      {
        "name": "blob",
        "value": "await response.blob()"
      },
      {
        "name": "url",
        "value": "URL.createObjectURL(blob)"
      },
      {
        "name": "link",
        "value": "document.createElement('a')"
      },
      {
        "name": "response",
        "value": "await fetch('/api/assessments/admin/banks/'+activeBank+'/csv-template',{credentials:'include'})"
      },
      {
        "name": "url",
        "value": "URL.createObjectURL(await response.blob()),link"
      },
      {
        "name": "reason",
        "value": "decision"
      },
      {
        "name": "reason",
        "value": "decision"
      },
      {
        "name": "result",
        "value": "await api('/api/assessments/admin/'+item.id+'/duplicate',{method:'POST'})"
      },
      {
        "name": "detail",
        "value": "await api('/api/assessments/admin/'+result.id)"
      },
      {
        "name": "body",
        "value": "assessmentPayload()"
      },
      {
        "name": "result",
        "value": "await api('/api/assessments/admin'+(editAssessment?'/'+editAssessment:''),{method:editAssessment?'PUT':'POST',body:JSON.stringify(body)})"
      },
      {
        "name": "result",
        "value": "await api('/api/assessments/admin/preview',{method:'POST',body:JSON.stringify(assessmentPayload())})"
      },
      {
        "name": "item",
        "value": "assessments.find(a"
      },
      {
        "name": "prompt",
        "value": "{publish:'Publish this assessment to the chosen students? Its questions, marks and assigned roster will be locked.',"
      },
      {
        "name": "data",
        "value": "await api('/api/assessments/admin/'+id+'/attempts')"
      },
      {
        "name": "next",
        "value": "{...f.questionMarkOverrides}"
      }
    ]
  },
  {
    "path": "src/pages/AdminDashboardPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "canManage",
        "value": "hasPermission(session,PERMISSIONS.MANAGE_STUDENTS)"
      }
    ]
  },
  {
    "path": "src/pages/AdminModerationPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "key",
        "value": "view+':'+status+':'+version,data"
      },
      {
        "name": "url",
        "value": "'/api/admin/community/'+view+'?status"
      },
      {
        "name": "controller",
        "value": "new AbortController()"
      },
      {
        "name": "next",
        "value": "await api(url+'&cursor"
      }
    ]
  },
  {
    "path": "src/pages/AdminNewsPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "categories",
        "value": "[...NEWS_CATEGORIES,...LEGACY_NEWS_CATEGORIES]"
      },
      {
        "name": "blank",
        "value": "{title:'',summary:'',body:'',category:'AI News',status:'draft',approval:'approved',featured:false,archived:false,autoArchive:true,sourceUrl:null,expiresAt:null,opportunity:{}}"
      },
      {
        "name": "request",
        "value": "useRef(null)"
      },
      {
        "name": "trigger",
        "value": "useRef(null)"
      },
      {
        "name": "load",
        "value": "useCallback(async()"
      },
      {
        "name": "controller",
        "value": "new AbortController()"
      },
      {
        "name": "params",
        "value": "new URLSearchParams({search,approval,offset:String(offset),limit:'20'})"
      },
      {
        "name": "options",
        "value": "{signal:controller.signal}"
      },
      {
        "name": "timer",
        "value": "setTimeout(load,200)"
      },
      {
        "name": "result",
        "value": "await api(path,{method,...(body"
      },
      {
        "name": "change",
        "value": "(key,value)"
      },
      {
        "name": "opportunity",
        "value": "(key,value)"
      },
      {
        "name": "id",
        "value": "useId()"
      },
      {
        "name": "common",
        "value": "{...props,id,value,onChange:event"
      },
      {
        "name": "local",
        "value": "value?new Date(Date.parse(value)-new Date(value).getTimezoneOffset()*60000).toISOString().slice(0,16):''"
      }
    ]
  },
  {
    "path": "src/pages/AdminStudentsPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "emptyForm",
        "value": "{ memberId:'',name:'',email:'',department:'',academicYear:'',status:'active' }"
      },
      {
        "name": "canManage",
        "value": "hasPermission(session,PERMISSIONS.MANAGE_STUDENTS)"
      },
      {
        "name": "panelTrigger",
        "value": "useRef(null)"
      },
      {
        "name": "bulkTrigger",
        "value": "useRef(null)"
      },
      {
        "name": "filteredItems",
        "value": "items.filter(item"
      },
      {
        "name": "load",
        "value": "useCallback(async ()"
      },
      {
        "name": "data",
        "value": "await api('/api/admin/users')"
      },
      {
        "name": "body",
        "value": "{"
      },
      {
        "name": "edited",
        "value": "Boolean(editingId)"
      },
      {
        "name": "id",
        "value": "useId()"
      }
    ]
  },
  {
    "path": "src/pages/ChangePasswordPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "navigate",
        "value": "useNavigate()"
      },
      {
        "name": "result",
        "value": "await changePassword(currentPassword,newPassword)"
      }
    ]
  },
  {
    "path": "src/pages/ChatPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "now",
        "value": "()"
      },
      {
        "name": "greeting",
        "value": "()"
      },
      {
        "name": "knowledge",
        "value": "useClubKnowledge()"
      },
      {
        "name": "id",
        "value": "useRef(1),end"
      },
      {
        "name": "answer",
        "value": "text"
      },
      {
        "name": "question",
        "value": "String(text||'').trim().slice(0,300)"
      },
      {
        "name": "reply",
        "value": "answerClubQuestion(question,knowledge)"
      },
      {
        "name": "q",
        "value": "params.get('q')"
      }
    ]
  },
  {
    "path": "src/pages/CommunityPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "filter",
        "value": "new URLSearchParams({sort,...(tag?{tag}:{}),...(query?{q:query}:{})}).toString()"
      },
      {
        "name": "key",
        "value": "filter+':'+version"
      },
      {
        "name": "data",
        "value": "result?.key"
      },
      {
        "name": "canModerate",
        "value": "hasPermission(session,PERMISSIONS.MODERATE_COMMUNITY)"
      },
      {
        "name": "controller",
        "value": "new AbortController()"
      },
      {
        "name": "next",
        "value": "await api('/api/community/posts?'+filter+'&cursor"
      }
    ]
  },
  {
    "path": "src/pages/CommunityPostPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "canModerate",
        "value": "hasPermission(session,PERMISSIONS.MODERATE_COMMUNITY),review"
      },
      {
        "name": "controller",
        "value": "new AbortController()"
      }
    ]
  },
  {
    "path": "src/pages/ForgotPasswordPage.jsx",
    "envVars": [],
    "constants": []
  },
  {
    "path": "src/pages/GalleryPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "YEAR",
        "value": "new Date().getFullYear()"
      },
      {
        "name": "CATEGORIES",
        "value": "['All','Events','Workshops','Projects','Community']"
      },
      {
        "name": "classify",
        "value": "text"
      },
      {
        "name": "value",
        "value": "String(text || '').toLowerCase()"
      },
      {
        "name": "publicMode",
        "value": "searchParams.get('tab')"
      },
      {
        "name": "mode",
        "value": "embedded ? initialMode : (['events','achievements'].includes(publicMode) ? publicMode : 'gallery')"
      },
      {
        "name": "selectMode",
        "value": "nextMode"
      },
      {
        "name": "next",
        "value": "new URLSearchParams(previous)"
      },
      {
        "name": "onKey",
        "value": "event"
      },
      {
        "name": "scroll",
        "value": "document.body.style.overflow"
      },
      {
        "name": "photos",
        "value": "useMemo(()"
      },
      {
        "name": "filtered",
        "value": "photos.filter(item"
      },
      {
        "name": "cmsEvents",
        "value": "content.filter(item"
      },
      {
        "name": "events",
        "value": "cmsEvents.length ? cmsEvents.map(item"
      },
      {
        "name": "cmsAchievements",
        "value": "content.filter(item"
      },
      {
        "name": "achievements",
        "value": "cmsAchievements.length ? cmsAchievements.map(item"
      },
      {
        "name": "index",
        "value": "photos.findIndex(item"
      },
      {
        "name": "Wrapper",
        "value": "embedded ? 'div' : 'main'"
      }
    ]
  },
  {
    "path": "src/pages/HomePage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "fallbackPanels",
        "value": "["
      },
      {
        "name": "knowledge",
        "value": "useClubKnowledge(open)"
      },
      {
        "name": "ask",
        "value": "(value)"
      },
      {
        "name": "text",
        "value": "value.trim()"
      },
      {
        "name": "reply",
        "value": "answerClubQuestion(text,knowledge)"
      },
      {
        "name": "panels",
        "value": "items.length ? items.map(item"
      }
    ]
  },
  {
    "path": "src/pages/LoginPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "navigate",
        "value": "useNavigate()"
      },
      {
        "name": "result",
        "value": "await signIn(identifier, password, remember)"
      }
    ]
  },
  {
    "path": "src/pages/MemberDirectoryPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "request",
        "value": "useRef(null)"
      },
      {
        "name": "load",
        "value": "useCallback(async (query,offset"
      },
      {
        "name": "controller",
        "value": "new AbortController()"
      },
      {
        "name": "data",
        "value": "await api(`/api/members?search"
      }
    ]
  },
  {
    "path": "src/pages/MemberProfilePage.jsx",
    "envVars": [],
    "constants": []
  },
  {
    "path": "src/pages/NewsPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "FILTERS",
        "value": "['All',...LEGACY_NEWS_CATEGORIES,...NEWS_CATEGORIES]"
      },
      {
        "name": "imageSet",
        "value": "[conceptPhotos[0],conceptPhotos[2],conceptPhotos[4],conceptPhotos[6],conceptPhotos[8],conceptPhotos[3]]"
      },
      {
        "name": "storyDialog",
        "value": "useRef(null)"
      },
      {
        "name": "stories",
        "value": "useMemo(()"
      },
      {
        "name": "featured",
        "value": "stories.find(item"
      },
      {
        "name": "latest",
        "value": "stories.filter(item"
      },
      {
        "name": "results",
        "value": "latest"
      },
      {
        "name": "previousFocus",
        "value": "document.activeElement"
      },
      {
        "name": "esc",
        "value": "event"
      },
      {
        "name": "controls",
        "value": "[...storyDialog.current.querySelectorAll('a[href],button:not(:disabled)')]"
      },
      {
        "name": "first",
        "value": "controls[0],last"
      },
      {
        "name": "saved",
        "value": "document.body.style.overflow"
      },
      {
        "name": "news",
        "value": "item.news"
      },
      {
        "name": "original",
        "value": "safeNewsUrl(news.sourceUrl)"
      },
      {
        "name": "registration",
        "value": "safeNewsUrl(news.opportunity?.registrationUrl)"
      }
    ]
  },
  {
    "path": "src/pages/NotificationsPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "labels",
        "value": "{"
      },
      {
        "name": "icons",
        "value": "{"
      },
      {
        "name": "navigate",
        "value": "useNavigate()"
      },
      {
        "name": "refresh",
        "value": "useCallback(async({showLoading"
      },
      {
        "name": "result",
        "value": "await api('/api/notifications?limit"
      },
      {
        "name": "visible",
        "value": "session.role"
      },
      {
        "name": "timer",
        "value": "window.setTimeout(()"
      },
      {
        "name": "interval",
        "value": "window.setInterval(()"
      },
      {
        "name": "Icon",
        "value": "icons[item.type]||Bell"
      }
    ]
  },
  {
    "path": "src/pages/StudentAchievementsPage.jsx",
    "envVars": [],
    "constants": []
  },
  {
    "path": "src/pages/StudentAssessmentAttemptPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "endpoint",
        "value": "'/api/assessments/student/attempts/'+attemptId"
      },
      {
        "name": "storageKey",
        "value": "'aiclub:attempt-draft:'+userId+':'+attemptId"
      },
      {
        "name": "state",
        "value": "useRef(null),values"
      },
      {
        "name": "persist",
        "value": "useCallback(()"
      },
      {
        "name": "anchor",
        "value": "useCallback(attempt"
      },
      {
        "name": "applyAttempt",
        "value": "useCallback(attempt"
      },
      {
        "name": "load",
        "value": "useCallback(async()"
      },
      {
        "name": "r",
        "value": "await api(endpoint)"
      },
      {
        "name": "server",
        "value": "Object.fromEntries(r.answers.map(a"
      },
      {
        "name": "syncStatus",
        "value": "useCallback(async()"
      },
      {
        "name": "r",
        "value": "await api(endpoint+'/status')"
      },
      {
        "name": "flush",
        "value": "useCallback(()"
      },
      {
        "name": "draft",
        "value": "JSON.parse(sessionStorage.getItem(storageKey)||'{}')"
      },
      {
        "name": "tick",
        "value": "setInterval(()"
      },
      {
        "name": "c",
        "value": "clock.current"
      },
      {
        "name": "left",
        "value": "Math.max(0,Math.ceil((c.expiry-c.server-(performance.now()-c.local))/1000))"
      },
      {
        "name": "retry",
        "value": "setInterval(()"
      },
      {
        "name": "poll",
        "value": "setInterval(syncStatus,15000)"
      },
      {
        "name": "online",
        "value": "()"
      },
      {
        "name": "hide",
        "value": "()"
      },
      {
        "name": "unload",
        "value": "e"
      },
      {
        "name": "assessment",
        "value": "payload?.assessment,attempt"
      },
      {
        "name": "locked",
        "value": "busy||remaining"
      },
      {
        "name": "next",
        "value": "{...values.current[current.id],...update}"
      },
      {
        "name": "r",
        "value": "await api(endpoint+'/submit',{method:'POST'})"
      },
      {
        "name": "isAnswered",
        "value": "(q)"
      },
      {
        "name": "isFlagged",
        "value": "(q)"
      },
      {
        "name": "answered",
        "value": "payload?.questions.filter(isAnswered).length||0,flagged"
      },
      {
        "name": "timer",
        "value": "remaining"
      },
      {
        "name": "old",
        "value": "values.current[current.id]?.selectedOptions||[]"
      }
    ]
  },
  {
    "path": "src/pages/StudentAssessmentDetailsPages.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "starting",
        "value": "useRef(false)"
      },
      {
        "name": "load",
        "value": "useCallback(async()"
      },
      {
        "name": "timer",
        "value": "setInterval(load,30000)"
      },
      {
        "name": "r",
        "value": "await api('/api/assessments/student/'+id+'/start',{method:'POST'})"
      },
      {
        "name": "load",
        "value": "useCallback(async()"
      }
    ]
  },
  {
    "path": "src/pages/StudentAssessmentsPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "navigate",
        "value": "useNavigate()"
      },
      {
        "name": "filter",
        "value": "assessmentFilters.some(([key])"
      },
      {
        "name": "data",
        "value": "await api('/api/assessments/student/'+id+'/history')"
      },
      {
        "name": "visible",
        "value": "items.filter(a"
      }
    ]
  },
  {
    "path": "src/pages/StudentDashboardPage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "fields",
        "value": "[profile.department,profile.academicYear,profile.githubUrl,profile.linkedinUrl,profile.description,profile.avatarUrl,profile.skills.length]"
      }
    ]
  },
  {
    "path": "src/pages/StudentGalleryPage.jsx",
    "envVars": [],
    "constants": []
  },
  {
    "path": "src/pages/StudentProfilePage.jsx",
    "envVars": [],
    "constants": [
      {
        "name": "emptyProfile",
        "value": "{ name:'',memberId:'',email:'',department:'',academicYear:'',githubUrl:'',linkedinUrl:'',hackerrankUrl:'',description:'',skills:[],avatarUrl:null }"
      },
      {
        "name": "data",
        "value": "await api('/api/students/me/profile',{ method:'PATCH',body:JSON.stringify({"
      },
      {
        "name": "input",
        "value": "event.currentTarget"
      },
      {
        "name": "file",
        "value": "input.files?.[0]"
      },
      {
        "name": "form",
        "value": "new FormData()"
      },
      {
        "name": "data",
        "value": "await api('/api/students/me/profile-photo',{ method:'POST',body:form })"
      },
      {
        "name": "id",
        "value": "useId()"
      }
    ]
  },
  {
    "path": "test/analytics.integration.test.js",
    "envVars": [
      "NODE_ENV",
      "TEST_DATABASE_URL",
      "AI_CLUB_ISOLATED_TEST",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "ALLOWED_ORIGINS"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-analytics-'))"
      },
      {
        "name": "isolatedUrl",
        "value": "new URL(process.env.TEST_DATABASE_URL || 'http://invalid')"
      },
      {
        "name": "password",
        "value": "randomBytes(24).toString('base64url'),hash"
      },
      {
        "name": "createAssessment",
        "value": "async(id,title,points,category,status,published,created)"
      },
      {
        "name": "jan",
        "value": "'2025-01-10T10:00:00.000Z',feb"
      },
      {
        "name": "assign",
        "value": "statement('INSERT INTO assessment_assigned_students(assessment_id,student_id) VALUES (?,?)')"
      },
      {
        "name": "headers",
        "value": "{cookie:[...this.cookies].map(([k,v])"
      },
      {
        "name": "r",
        "value": "await fetch(base+route,{method,headers,body})"
      },
      {
        "name": "pair",
        "value": "c.split('"
      },
      {
        "name": "server",
        "value": "createApp().listen(0,'127.0.0.1')"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:'+server.address().port,route"
      },
      {
        "name": "admin",
        "value": "new Client(),student"
      },
      {
        "name": "get",
        "value": "async suffix"
      },
      {
        "name": "d",
        "value": "await get('')"
      },
      {
        "name": "a",
        "value": "d.assessments.find(a"
      },
      {
        "name": "b",
        "value": "d.assessments.find(a"
      },
      {
        "name": "detail",
        "value": "await get('/student/one')"
      },
      {
        "name": "x",
        "value": "await admin.request(base,route+'/report/'+type+'/xlsx?id"
      },
      {
        "name": "book",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "p",
        "value": "await admin.request(base,route+'/report/'+type+'/pdf?id"
      }
    ]
  },
  {
    "path": "test/assessment-sidebar-visibility.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "read",
        "value": "path"
      },
      {
        "name": "sidebar",
        "value": "read('../src/components/DashboardShell.jsx')"
      },
      {
        "name": "hook",
        "value": "read('../src/lib/useStudentAssessments.js')"
      },
      {
        "name": "api",
        "value": "read('../server/routes/assessments.js')"
      },
      {
        "name": "studentPage",
        "value": "read('../src/pages/StudentAssessmentsPage.jsx')"
      }
    ]
  },
  {
    "path": "test/assessment-workflow.playwright.test.js",
    "envVars": [
      "NODE_ENV",
      "TEST_DATABASE_URL",
      "AI_CLUB_ISOLATED_TEST",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "ALLOWED_ORIGINS",
      "CHROME_PATH"
    ],
    "constants": [
      {
        "name": "testUrl",
        "value": "new URL(process.env.TEST_DATABASE_URL||'http://invalid')"
      },
      {
        "name": "webPort",
        "value": "await new Promise((resolve,reject)"
      },
      {
        "name": "server",
        "value": "net.createServer()"
      },
      {
        "name": "port",
        "value": "server.address().port"
      },
      {
        "name": "adminId",
        "value": "'pw-assessment-admin',studentId"
      },
      {
        "name": "createdAt",
        "value": "now()"
      },
      {
        "name": "apiServer",
        "value": "createApp().listen(0,'127.0.0.1')"
      },
      {
        "name": "apiUrl",
        "value": "'http://127.0.0.1:'+apiServer.address().port"
      },
      {
        "name": "vite",
        "value": "await createServer({configFile:'vite.config.js',mode:'development',server:{host:'127.0.0.1',port:webPort,strictPort:true,proxy:{'/api':{target:apiUrl,changeOrigin:false}}}})"
      },
      {
        "name": "adminContext",
        "value": "await browser.newContext(),adminPage"
      },
      {
        "name": "studentContext",
        "value": "await browser.newContext(),studentPage"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:'+webPort"
      },
      {
        "name": "login",
        "value": "async(page,identifier)"
      },
      {
        "name": "checkLayout",
        "value": "async(page,label)"
      },
      {
        "name": "layout",
        "value": "await page.evaluate(()"
      },
      {
        "name": "questionForm",
        "value": "adminPage.locator('form.assessment-form')"
      },
      {
        "name": "questionList",
        "value": "await adminPage.evaluate(async()"
      },
      {
        "name": "banks",
        "value": "await (await fetch('/api/assessments/admin/banks')).json()"
      },
      {
        "name": "bank",
        "value": "banks.items.find(item"
      },
      {
        "name": "questionRow",
        "value": "adminPage.locator('.assessment-question-item').filter({hasText:'What does AI stand for in this Playwright assessment?'})"
      },
      {
        "name": "attemptId",
        "value": "new URL(studentPage.url()).pathname.split('/').at(-1)"
      }
    ]
  },
  {
    "path": "test/assessments.integration.test.js",
    "envVars": [
      "NODE_ENV",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "ALLOWED_ORIGINS"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'ai-club-assessment-'))"
      },
      {
        "name": "password",
        "value": "'Secure-assessment-QA-42!'"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "pair",
        "value": "value.split('"
      },
      {
        "name": "headers",
        "value": "{ cookie: this.cookieHeader(), origin: 'http://localhost:5174' }"
      },
      {
        "name": "response",
        "value": "await fetch(base + route, { method, headers, ...(form ? { body: form } : body"
      },
      {
        "name": "type",
        "value": "response.headers.get('content-type') || ''"
      },
      {
        "name": "data",
        "value": "type.includes('json') ? await response.json() : await response.arrayBuffer()"
      },
      {
        "name": "result",
        "value": "await this.request(base, '/api/auth/login', { method: 'POST', body: { identifier, password } })"
      },
      {
        "name": "admin",
        "value": "new Client(), student"
      },
      {
        "name": "bankPath",
        "value": "'/api/assessments/admin/banks'"
      },
      {
        "name": "adminPath",
        "value": "'/api/assessments/admin'"
      },
      {
        "name": "studentPath",
        "value": "'/api/assessments/student'"
      },
      {
        "name": "server",
        "value": "createApp().listen(0, '127.0.0.1')"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:' + server.address().port"
      },
      {
        "name": "bankId",
        "value": "result.data.id"
      },
      {
        "name": "questionA",
        "value": "{ kind: 'mcq', prompt: 'What does AI mean?', options: ['Artificial Intelligence', 'A', 'B', 'C'], correctOption: 0, points: 2, language: '', externalUrl: '',difficulty:'MEDIUM' }"
      },
      {
        "name": "questionB",
        "value": "{ kind: 'mcq', prompt: 'Which is Python?', options: ['A snake only', 'A language', 'A browser', 'A laptop'], correctOption: 1, points: 2, language: '', externalUrl: '',difficulty:'MEDIUM' }"
      },
      {
        "name": "questions",
        "value": "(await admin.request(base, bankPath + '/' + bankId + '/questions')).data.items"
      },
      {
        "name": "workbook",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "sheet",
        "value": "workbook.addWorksheet('Questions')"
      },
      {
        "name": "form",
        "value": "new FormData()"
      },
      {
        "name": "pending",
        "value": "(await admin.request(base,bankPath+'/'+bankId+'/questions?reviewStatus"
      },
      {
        "name": "approved",
        "value": "(await admin.request(base,bankPath+'/'+bankId+'/approved-questions')).data.items"
      },
      {
        "name": "invalid",
        "value": "{ ...assessmentBody(bankId), pointsMode: 'custom', totalPoints: 5 }"
      },
      {
        "name": "incompleteDraft",
        "value": "await admin.request(base, adminPath, data(invalid))"
      },
      {
        "name": "assessmentId",
        "value": "result.data.id"
      },
      {
        "name": "snapshot",
        "value": "(await admin.request(base, adminPath + '/' + assessmentId)).data.questions"
      },
      {
        "name": "attemptId",
        "value": "result.data.attempt.id"
      },
      {
        "name": "countRow",
        "value": "await queryOne('SELECT count(*) n FROM assessment_attempts')"
      },
      {
        "name": "withdrawnId",
        "value": "result.data.id"
      },
      {
        "name": "startedWithdrawal",
        "value": "await student.request(base,studentPath+'/'+withdrawnId+'/start',{method:'POST'})"
      },
      {
        "name": "withdrawnAttemptId",
        "value": "startedWithdrawal.data.attempt.id"
      },
      {
        "name": "beforeWithdraw",
        "value": "await student.request(base,studentPath+'/attempts/'+withdrawnAttemptId)"
      },
      {
        "name": "republished",
        "value": "await admin.request(base,adminPath+'/'+withdrawnId)"
      },
      {
        "name": "hiddenAttempt",
        "value": "await student.request(base,studentPath+'/attempts/'+withdrawnAttemptId)"
      },
      {
        "name": "codingBank",
        "value": "result.data.id"
      },
      {
        "name": "codeAssessment",
        "value": "result.data.id"
      },
      {
        "name": "started",
        "value": "await student.request(base, studentPath + '/' + codeAssessment + '/start', { method: 'POST' })"
      },
      {
        "name": "codeAttempt",
        "value": "started.data.attempt.id"
      },
      {
        "name": "codeQuestion",
        "value": "(await student.request(base, studentPath + '/attempts/' + codeAttempt)).data.questions[0]"
      },
      {
        "name": "testCheck",
        "value": "await queryOne('SELECT 1 as live')"
      }
    ]
  },
  {
    "path": "test/auth-routing.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "app",
        "value": "fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "context",
        "value": "fs.readFileSync(new URL('../src/context/AuthContext.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "source",
        "value": "fs.readFileSync(new URL(file,import.meta.url),'utf8')"
      }
    ]
  },
  {
    "path": "test/auth-security.integration.test.js",
    "envVars": [
      "NODE_ENV",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "ALLOWED_ORIGINS"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'ai-club-auth-'))"
      },
      {
        "name": "passwords",
        "value": "{"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "index",
        "value": "pair.indexOf('"
      },
      {
        "name": "key",
        "value": "pair.slice(0, index)"
      },
      {
        "name": "cookieValue",
        "value": "pair.slice(index + 1)"
      },
      {
        "name": "response",
        "value": "await fetch(`${base}/api/auth/csrf`, { headers: { cookie: this.cookieHeader() } })"
      },
      {
        "name": "body",
        "value": "await response.json()"
      },
      {
        "name": "headers",
        "value": "{ cookie: this.cookieHeader() }"
      },
      {
        "name": "response",
        "value": "await fetch(base + route, {"
      },
      {
        "name": "data",
        "value": "response.status"
      },
      {
        "name": "server",
        "value": "createApp().listen(0, '127.0.0.1')"
      },
      {
        "name": "base",
        "value": "`http://127.0.0.1:${server.address().port}`"
      },
      {
        "name": "missingCsrf",
        "value": "new Client()"
      },
      {
        "name": "student",
        "value": "new Client()"
      },
      {
        "name": "regular",
        "value": "new Client()"
      },
      {
        "name": "superAdmin",
        "value": "new Client()"
      },
      {
        "name": "createdAdminId",
        "value": "result.data.id"
      },
      {
        "name": "temporaryAdmin",
        "value": "new Client()"
      },
      {
        "name": "changedAdmin",
        "value": "await queryOne('SELECT must_change_password FROM users WHERE id"
      },
      {
        "name": "sCount",
        "value": "await queryOne(`SELECT count(*)::int as count FROM sessions WHERE user_id"
      },
      {
        "name": "resetStudent",
        "value": "new Client()"
      },
      {
        "name": "auditDetails",
        "value": "await queryOne(`SELECT details FROM activity_logs WHERE action"
      },
      {
        "name": "detailsStr",
        "value": "typeof auditDetails.details"
      },
      {
        "name": "adminCount",
        "value": "await queryOne(`SELECT count(*)::int as count FROM users WHERE role"
      }
    ]
  },
  {
    "path": "test/chat-assistant.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "published",
        "value": "{available:{content:true,gallery:true,settings:true},"
      },
      {
        "name": "empty",
        "value": "{available:{content:true,gallery:true,settings:true},content:[],gallery:[],settings:{}}"
      },
      {
        "name": "ask",
        "value": "(q,data"
      },
      {
        "name": "answer",
        "value": "ask('Any upcoming hackathons?')"
      },
      {
        "name": "answer",
        "value": "ask('How many photos?',{available:{gallery:false}})"
      },
      {
        "name": "password",
        "value": "ask('What is my password?')"
      },
      {
        "name": "app",
        "value": "readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "home",
        "value": "readFileSync(new URL('../src/pages/HomePage.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "full",
        "value": "readFileSync(new URL('../src/pages/ChatPage.jsx',import.meta.url),'utf8')"
      }
    ]
  },
  {
    "path": "test/community-migration.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-community-migration-'))"
      },
      {
        "name": "databasePath",
        "value": "path.join(root,'version6.db'),database"
      },
      {
        "name": "sql",
        "value": "fs.readFileSync(path.join('server/migrations',file),'utf8')"
      },
      {
        "name": "time",
        "value": "new Date().toISOString()"
      },
      {
        "name": "names",
        "value": "database.prepare(\"SELECT name FROM sqlite_master WHERE type"
      },
      {
        "name": "before",
        "value": "Object.fromEntries(names.map(name"
      },
      {
        "name": "report",
        "value": "runMigrations(database,{databasePath,backupDir:path.join(root,'backups')})"
      },
      {
        "name": "rows",
        "value": "database.prepare('SELECT * FROM \"'+name+'\" ORDER BY rowid').all()"
      },
      {
        "name": "uploadDir",
        "value": "path.join(root,'uploads')"
      },
      {
        "name": "mediaDatabase",
        "value": "new Database(databasePath)"
      },
      {
        "name": "image",
        "value": "await sharp({create:{width:20,height:20,channels:3,background:'#5049e7'}}).webp().toBuffer()"
      },
      {
        "name": "full",
        "value": "backupCommunityInstance({databasePath,uploadDir,backupDir:path.join(root,'full-backup')})"
      },
      {
        "name": "restoredPath",
        "value": "path.join(root,'restored.db')"
      },
      {
        "name": "restored",
        "value": "new Database(restoredPath,{readonly:true})"
      },
      {
        "name": "restoredUploads",
        "value": "path.join(root,'restored-uploads')"
      }
    ]
  },
  {
    "path": "test/community.integration.test.js",
    "envVars": [
      "TEST_DATABASE_URL",
      "UPLOAD_DIR"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'ai-club-community-'))"
      },
      {
        "name": "password",
        "value": "'Community-QA-42!secure'"
      },
      {
        "name": "users",
        "value": "["
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "h",
        "value": "{ origin: 'http://localhost:5182', cookie: [...this.cookies].map(([k, v])"
      },
      {
        "name": "response",
        "value": "await fetch(this.base + url, { method, headers: h, body: data })"
      },
      {
        "name": "pair",
        "value": "value.split('"
      },
      {
        "name": "result",
        "value": "response.headers.get('content-type')?.includes('json')"
      },
      {
        "name": "server",
        "value": "createApp().listen(0, '127.0.0.1')"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:' + server.address().port"
      },
      {
        "name": "clients",
        "value": "Object.fromEntries(users.map(([id])"
      },
      {
        "name": "member",
        "value": "clients.member, other"
      },
      {
        "name": "anon",
        "value": "new Client()"
      },
      {
        "name": "post",
        "value": "(title"
      },
      {
        "name": "create",
        "value": "async (client, title, extra"
      },
      {
        "name": "result",
        "value": "await client.request('/api/community/posts', { method: 'POST', body: post(title, extra) })"
      },
      {
        "name": "token",
        "value": "member.token"
      },
      {
        "name": "image",
        "value": "await sharp({ create: { width: 80, height: 40, channels: 3, background: '#5049e7' } })"
      },
      {
        "name": "metadata",
        "value": "await sharp(result.data).metadata()"
      },
      {
        "name": "theftCount",
        "value": "await queryOne(\"SELECT count(*) n FROM community_posts WHERE title"
      },
      {
        "name": "created",
        "value": "await create(member, 'QA image project', { attachments: [{ id: mediaId, description: 'Synthetic purple test image' }] })"
      },
      {
        "name": "wide",
        "value": "await sharp({ create: { width: 8193, height: 1, channels: 3, background: '#111833' } }).png().toBuffer()"
      },
      {
        "name": "gif",
        "value": "Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')"
      },
      {
        "name": "second",
        "value": "await create(member, 'QA second post')"
      },
      {
        "name": "detailResponse",
        "value": "await member.request('/api/community/posts/' + postId)"
      },
      {
        "name": "detail",
        "value": "detailResponse.data.post"
      },
      {
        "name": "first",
        "value": "await member.request('/api/community/posts?limit"
      },
      {
        "name": "next",
        "value": "await member.request('/api/community/posts?limit"
      },
      {
        "name": "found",
        "value": "await member.request('/api/community/posts?q"
      },
      {
        "name": "events",
        "value": "[]"
      },
      {
        "name": "listener",
        "value": "e"
      },
      {
        "name": "deepest",
        "value": "result.data.comment.id"
      },
      {
        "name": "different",
        "value": "await create(other, 'QA another discussion')"
      },
      {
        "name": "children",
        "value": "await member.request('/api/community/posts/' + postId + '/comments?parentId"
      },
      {
        "name": "r",
        "value": "await member.request('/api/community/posts/' + postId + '/vote', { method: 'PUT', body: { value } })"
      },
      {
        "name": "retries",
        "value": "await Promise.all(Array.from({ length: 12 }, ()"
      },
      {
        "name": "voteCount",
        "value": "await queryOne('SELECT count(*) n FROM community_post_votes WHERE post_id"
      },
      {
        "name": "pins",
        "value": "[]"
      },
      {
        "name": "p",
        "value": "await create(moderator, 'QA announcement ' + i)"
      },
      {
        "name": "fourth",
        "value": "await create(moderator, 'QA fourth pin')"
      },
      {
        "name": "feed",
        "value": "(await member.request('/api/community/posts')).data"
      },
      {
        "name": "pinRow",
        "value": "await queryOne('SELECT is_pinned FROM community_posts WHERE id"
      },
      {
        "name": "auditLog",
        "value": "await queryOne(\"SELECT count(*) n FROM activity_logs WHERE action"
      },
      {
        "name": "report",
        "value": "await other.request('/api/community/reports', { method: 'POST', body: { targetType: 'post', targetId: postId, reason: 'QA code of conduct review' } })"
      },
      {
        "name": "action",
        "value": "async (act)"
      },
      {
        "name": "pinRow",
        "value": "await queryOne('SELECT is_pinned FROM community_posts WHERE id"
      },
      {
        "name": "hideLog",
        "value": "await queryOne(\"SELECT count(*) n FROM activity_logs WHERE entity_id"
      },
      {
        "name": "children",
        "value": "(await member.request('/api/community/posts/' + postId + '/comments?parentId"
      },
      {
        "name": "responses",
        "value": "[]"
      },
      {
        "name": "ids",
        "value": "[], time"
      },
      {
        "name": "batchSize",
        "value": "500"
      },
      {
        "name": "values",
        "value": "[]"
      },
      {
        "name": "params",
        "value": "[]"
      },
      {
        "name": "id",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "started",
        "value": "performance.now()"
      },
      {
        "name": "first",
        "value": "await member.request('/api/community/posts?limit"
      },
      {
        "name": "elapsed",
        "value": "performance.now() - started"
      },
      {
        "name": "second",
        "value": "await member.request('/api/community/posts?limit"
      },
      {
        "name": "plan",
        "value": "await queryRows(\"EXPLAIN SELECT * FROM community_posts WHERE status"
      },
      {
        "name": "rootComments",
        "value": "(await member.request('/api/community/posts/' + postId + '/comments')).data.items"
      },
      {
        "name": "buffer",
        "value": "await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer()"
      },
      {
        "name": "staged",
        "value": "(await member.request('/api/community/uploads', { method: 'POST', file: { buffer } })).data.image"
      },
      {
        "name": "stored",
        "value": "await queryRows('SELECT storage_key FROM community_media_variants WHERE media_id"
      },
      {
        "name": "byline",
        "value": "(await other.request('/api/community/posts/' + postId)).data.post.author"
      },
      {
        "name": "bodyRow",
        "value": "await queryOne('SELECT body FROM community_posts WHERE id"
      },
      {
        "name": "verifyCheck",
        "value": "await queryOne('SELECT 1 as live')"
      }
    ]
  },
  {
    "path": "test/dashboard-design.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "css",
        "value": "fs.readFileSync(new URL('../src/components/Dashboard.css',import.meta.url),'utf8').replace(/#([a-f\\d])([a-f\\d])([a-f\\d])(?![a-f\\d])/gi,(_,r,g,b)"
      },
      {
        "name": "channels",
        "value": "hex.match(/[a-f\\d]{2}/gi).map(value"
      },
      {
        "name": "values",
        "value": "[luminance(a),luminance(b)].sort((x,y)"
      },
      {
        "name": "authCss",
        "value": "fs.readFileSync(new URL('../src/components/PortalAuth.css',import.meta.url),'utf8')"
      },
      {
        "name": "authJsx",
        "value": "fs.readFileSync(new URL('../src/components/PortalAuth.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "portalCss",
        "value": "fs.readFileSync(new URL('../src/components/InnovationCampus.css',import.meta.url),'utf8')"
      },
      {
        "name": "portalJsx",
        "value": "fs.readFileSync(new URL('../src/components/InnovationCampus.jsx',import.meta.url),'utf8')"
      }
    ]
  },
  {
    "path": "test/demo-security.integration.test.js",
    "envVars": [
      "NODE_ENV",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "ALLOWED_ORIGINS",
      "NODE_ENV",
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "temp",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'ai-club-demo-safety-'))"
      },
      {
        "name": "password",
        "value": "crypto.randomBytes(24).toString('base64url')"
      },
      {
        "name": "hash",
        "value": "await hashPassword(password)"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "demoCookies",
        "value": "{}, ordinaryCookies"
      },
      {
        "name": "demoUser",
        "value": "await sessionUser({ cookies: demoCookies })"
      },
      {
        "name": "ordinaryUser",
        "value": "await sessionUser({ cookies: ordinaryCookies })"
      },
      {
        "name": "server",
        "value": "createApp().listen(0, '127.0.0.1')"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:' + server.address().port"
      },
      {
        "name": "session",
        "value": "{}"
      },
      {
        "name": "csrf",
        "value": "await fetch(base + '/api/auth/csrf')"
      },
      {
        "name": "index",
        "value": "pair.indexOf('"
      },
      {
        "name": "token",
        "value": "(await csrf.json()).csrfToken"
      }
    ]
  },
  {
    "path": "test/development-config.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "projectRoot",
        "value": "path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')"
      },
      {
        "name": "separator",
        "value": "line.indexOf('"
      },
      {
        "name": "env",
        "value": "readEnv(path.join(projectRoot, '.env.example'))"
      },
      {
        "name": "databaseUrl",
        "value": "new URL(env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/aiclub_db')"
      },
      {
        "name": "config",
        "value": "await createViteConfig({ mode: 'development', command: 'serve' })"
      }
    ]
  },
  {
    "path": "test/homepage-videos.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "root",
        "value": "path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')"
      },
      {
        "name": "source",
        "value": "fs.readFileSync(path.join(root,'src/components/ScrollVideoStory.jsx'),'utf8')"
      },
      {
        "name": "names",
        "value": "['hero-particle-ribbon-web.mp4','section-discover.mp4','section-create.mp4','section-connect.mp4']"
      },
      {
        "name": "file",
        "value": "path.join(root,'public','web-video',name)"
      },
      {
        "name": "size",
        "value": "fs.statSync(file).size"
      },
      {
        "name": "fd",
        "value": "fs.openSync(file,'r')"
      },
      {
        "name": "header",
        "value": "Buffer.alloc(12)"
      },
      {
        "name": "attr",
        "value": "fs.readFileSync(path.join(root,'.gitattributes'),'utf8')"
      }
    ]
  },
  {
    "path": "test/member-directory.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "current",
        "value": "[{ id:'a',name:'First' },{ id:'b',name:'Before update' }]"
      },
      {
        "name": "result",
        "value": "mergeMembers(current,[{ id:'b',name:'After update' },{ id:'c',name:'Last' }])"
      }
    ]
  },
  {
    "path": "test/member-platform.integration.test.js",
    "envVars": [
      "NODE_ENV",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "UPLOAD_DIR",
      "ALLOWED_ORIGINS"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'ai-club-members-'))"
      },
      {
        "name": "adminPassword",
        "value": "'Admin-integration-password-42!'"
      },
      {
        "name": "temporaryPassword",
        "value": "'Student-temporary-password-42!'"
      },
      {
        "name": "permanentPassword",
        "value": "'Student-permanent-password-84!'"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "index",
        "value": "pair.indexOf('"
      },
      {
        "name": "key",
        "value": "pair.slice(0, index)"
      },
      {
        "name": "cookieValue",
        "value": "pair.slice(index + 1)"
      },
      {
        "name": "response",
        "value": "await fetch(`${base}/api/auth/csrf`, { headers: { cookie: this.cookieHeader() } })"
      },
      {
        "name": "headers",
        "value": "{ cookie: this.cookieHeader(), origin: 'http://localhost:5174' }"
      },
      {
        "name": "response",
        "value": "await fetch(base + route, {"
      },
      {
        "name": "contentType",
        "value": "response.headers.get('content-type') || ''"
      },
      {
        "name": "data",
        "value": "response.status"
      },
      {
        "name": "server",
        "value": "createApp().listen(0, '127.0.0.1')"
      },
      {
        "name": "base",
        "value": "`http://127.0.0.1:${server.address().port}`"
      },
      {
        "name": "anonymous",
        "value": "new Client()"
      },
      {
        "name": "admin",
        "value": "new Client()"
      },
      {
        "name": "studentId",
        "value": "result.data.id"
      },
      {
        "name": "student",
        "value": "new Client()"
      },
      {
        "name": "invalidPhoto",
        "value": "new FormData()"
      },
      {
        "name": "png",
        "value": "Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII"
      },
      {
        "name": "photo",
        "value": "new FormData()"
      },
      {
        "name": "avatarUrl",
        "value": "result.data.avatarUrl"
      },
      {
        "name": "fileId",
        "value": "avatarUrl.split('/').at(-1)"
      },
      {
        "name": "studentUser",
        "value": "await queryOne('SELECT name FROM users WHERE id"
      },
      {
        "name": "avatarFile",
        "value": "await queryOne('SELECT is_public FROM files WHERE id"
      },
      {
        "name": "replacement",
        "value": "new FormData()"
      },
      {
        "name": "galleryInput",
        "value": "{ title: 'Test gallery', altText: 'Test image description', fileId, status: 'published' }"
      },
      {
        "name": "cmsUpload",
        "value": "new FormData()"
      },
      {
        "name": "cmsId",
        "value": "result.data.id"
      },
      {
        "name": "galleryId",
        "value": "result.data.id"
      },
      {
        "name": "galleryItem",
        "value": "await queryOne('SELECT file_id FROM gallery_items WHERE id"
      },
      {
        "name": "document",
        "value": "new FormData()"
      },
      {
        "name": "documentId",
        "value": "result.data.id"
      },
      {
        "name": "otherSession",
        "value": "new Client()"
      },
      {
        "name": "first",
        "value": "(await admin.request(base, '/api/members?search"
      },
      {
        "name": "second",
        "value": "(await admin.request(base, '/api/members?search"
      },
      {
        "name": "third",
        "value": "(await admin.request(base, '/api/members?search"
      },
      {
        "name": "auditDetails",
        "value": "await queryOne(\"SELECT details FROM activity_logs WHERE action"
      },
      {
        "name": "detailsStr",
        "value": "typeof auditDetails.details"
      }
    ]
  },
  {
    "path": "test/migrations.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "migrationDir",
        "value": "path.resolve('server','migrations')"
      },
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-media-migration-'))"
      },
      {
        "name": "databasePath",
        "value": "path.join(root,'legacy.db')"
      },
      {
        "name": "database",
        "value": "new Database(databasePath)"
      },
      {
        "name": "sql",
        "value": "fs.readFileSync(path.join(migrationDir,file),'utf8')"
      },
      {
        "name": "time",
        "value": "new Date().toISOString()"
      },
      {
        "name": "report",
        "value": "runMigrations(database,{ databasePath,backupDir:path.join(root,'backups') })"
      },
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-migration-'))"
      },
      {
        "name": "databasePath",
        "value": "path.join(root,'legacy.db')"
      },
      {
        "name": "backupDir",
        "value": "path.join(root,'backups')"
      },
      {
        "name": "database",
        "value": "new Database(databasePath)"
      },
      {
        "name": "now",
        "value": "new Date().toISOString()"
      },
      {
        "name": "insertUser",
        "value": "database.prepare(`INSERT INTO users"
      },
      {
        "name": "report",
        "value": "runMigrations(database,{ databasePath,backupDir })"
      },
      {
        "name": "second",
        "value": "runMigrations(database,{ databasePath,backupDir })"
      },
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-blank-migration-'))"
      },
      {
        "name": "databasePath",
        "value": "path.join(root,'blank.db')"
      },
      {
        "name": "database",
        "value": "new Database(databasePath)"
      },
      {
        "name": "report",
        "value": "runMigrations(database,{ databasePath,backupDir:path.join(root,'backups') })"
      }
    ]
  },
  {
    "path": "test/news-backup.test.js",
    "envVars": [
      "TEST_DATABASE_URL",
      "DATABASE_URL",
      "TEST_DATABASE_URL"
    ],
    "constants": [
      {
        "name": "db",
        "value": "await import('../server/pg.js')"
      },
      {
        "name": "folder",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-news-backup-'))"
      },
      {
        "name": "before",
        "value": "await db.queryOne(\"SELECT * FROM news_details WHERE content_id"
      },
      {
        "name": "backup",
        "value": "await backupDatabase(folder)"
      }
    ]
  },
  {
    "path": "test/news-sources.integration.test.js",
    "envVars": [
      "TEST_DATABASE_URL",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "db",
        "value": "await import('../server/db.js')"
      },
      {
        "name": "marker",
        "value": "'official-source-qa-'+crypto.randomUUID()"
      },
      {
        "name": "nasa",
        "value": "sourceCatalog.find(source"
      },
      {
        "name": "nist",
        "value": "sourceCatalog.find(source"
      },
      {
        "name": "events",
        "value": "sourceCatalog.find(source"
      },
      {
        "name": "service",
        "value": "createNewsService(db)"
      },
      {
        "name": "sources",
        "value": "[nasa,nist,events]"
      },
      {
        "name": "inputs",
        "value": "["
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:'+server.address().port"
      },
      {
        "name": "publicNews",
        "value": "async()"
      },
      {
        "name": "response",
        "value": "await fetch(base+'/api/public/news?search"
      },
      {
        "name": "pending",
        "value": "await db.queryOne("
      }
    ]
  },
  {
    "path": "test/news-sources.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "byId",
        "value": "id"
      },
      {
        "name": "sampleRss",
        "value": "(title,url)"
      },
      {
        "name": "source",
        "value": "byId(id)"
      },
      {
        "name": "pg",
        "value": "await PGlite.create()"
      },
      {
        "name": "rows",
        "value": "(await pg.query('SELECT id,enabled FROM news_sources ORDER BY id')).rows"
      },
      {
        "name": "fixtures",
        "value": "["
      },
      {
        "name": "parsed",
        "value": "parseFeed(sampleRss(title,url))[0]"
      },
      {
        "name": "normalized",
        "value": "normalizeArticle(parsed,source)"
      },
      {
        "name": "source",
        "value": "byId('nist-events')"
      },
      {
        "name": "article",
        "value": "normalizeArticle(parseFeed(sampleRss('Artificial Intelligence AI News technology webinar','https://www.nist.gov/news-events/events/2026/10/ai-webinar'))[0],source)"
      },
      {
        "name": "pg",
        "value": "await PGlite.create()"
      },
      {
        "name": "adapter",
        "value": "{"
      },
      {
        "name": "item",
        "value": "(await pg.query('SELECT c.status,n.category,n.approval FROM content_entries c JOIN news_details n ON n.content_id"
      },
      {
        "name": "source",
        "value": "byId('nist-events')"
      },
      {
        "name": "entry",
        "value": "parseFeed(sampleRss('Future developer webinar','https://www.nist.gov/news-events/events/2026/10/developer-webinar'))[0]"
      },
      {
        "name": "upcoming",
        "value": "normalizeArticle({...entry,publishedAt:'Wed, 28 Oct 2026 13:00:00 +0000'},source,Date.parse('2026-10-22T08:00:00Z'))"
      }
    ]
  },
  {
    "path": "test/news.integration.test.js",
    "envVars": [
      "TEST_DATABASE_URL",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "NODE_ENV",
      "NEWS_CRON_SECRET",
      "NEWS_CRON_SECRET"
    ],
    "constants": [
      {
        "name": "db",
        "value": "await import('../server/db.js')"
      },
      {
        "name": "prefix",
        "value": "crypto.randomUUID()"
      },
      {
        "name": "password",
        "value": "crypto.randomBytes(24).toString('base64url')"
      },
      {
        "name": "server",
        "value": "createApp().listen(0,'127.0.0.1')"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:'+server.address().port"
      },
      {
        "name": "cookies",
        "value": "new Map()"
      },
      {
        "name": "response",
        "value": "await fetch(base+path,{method,headers:{cookie:[...cookies].map(([key,value])"
      },
      {
        "name": "pair",
        "value": "cookie.split('"
      },
      {
        "name": "index",
        "value": "pair.indexOf('"
      },
      {
        "name": "guest",
        "value": "await client()"
      },
      {
        "name": "student",
        "value": "await client('student')"
      },
      {
        "name": "admin",
        "value": "await client('admin')"
      },
      {
        "name": "editor",
        "value": "await client('editor')"
      },
      {
        "name": "form",
        "value": "{title:'Manual QA <img src"
      },
      {
        "name": "manual",
        "value": "response.data.id"
      },
      {
        "name": "event",
        "value": "{...form,title:'QA hackathon',category:'Hackathons',status:'draft',approval:'pending',opportunity:{registrationDeadline:'2026-01-01T00:00:00Z',verificationStatus:'unverified'}}"
      },
      {
        "name": "eventId",
        "value": "response.data.id"
      },
      {
        "name": "source",
        "value": "sourceCatalog.find(item"
      },
      {
        "name": "article",
        "value": "normalizeArticle({title:'QA research',url:'https://arxiv.org/abs/2610.98765',externalId:prefix,publishedAt:'2026-10-20T00:00:00Z',categories:['cs.AI']},source)"
      },
      {
        "name": "collected",
        "value": "await db.queryOne('SELECT content_id FROM news_details WHERE external_id"
      }
    ]
  },
  {
    "path": "test/news.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "source",
        "value": "sourceCatalog.find(item"
      },
      {
        "name": "atom",
        "value": "(id"
      },
      {
        "name": "entry",
        "value": "parseFeed(atom())[0]"
      },
      {
        "name": "rss",
        "value": "parseFeed('<rss version"
      },
      {
        "name": "result",
        "value": "normalizeArticle(parseFeed(atom())[0],source)"
      },
      {
        "name": "pg",
        "value": "await PGlite.create()"
      },
      {
        "name": "adapter",
        "value": "{query:(sql,params)"
      },
      {
        "name": "before",
        "value": "(await pg.query(\"SELECT * FROM content_entries WHERE id"
      },
      {
        "name": "service",
        "value": "createNewsService(adapter,{fetcher:async()"
      },
      {
        "name": "run",
        "value": "await service.collect()"
      },
      {
        "name": "pending",
        "value": "normalizeArticle(parseFeed(atom('2610.22222'))[0],source)"
      },
      {
        "name": "opportunity",
        "value": "{...pending,canonicalUrl:'https://arxiv.org/abs/2610.33333',externalId:'competition',category:'Hackathons'}"
      },
      {
        "name": "broken",
        "value": "createNewsService(adapter,{fetcher:async()"
      },
      {
        "name": "failed",
        "value": "await broken.collect()"
      }
    ]
  },
  {
    "path": "test/notifications.integration.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "db",
        "value": "new PGlite()"
      },
      {
        "name": "users",
        "value": "['admin','student','other']"
      },
      {
        "name": "broadcast",
        "value": "await addNotification(db,{"
      },
      {
        "name": "unread",
        "value": "async user"
      },
      {
        "name": "result",
        "value": "await db.query(`SELECT n.id FROM notification_events n WHERE"
      },
      {
        "name": "studentNotifications",
        "value": "await db.query(\"SELECT type FROM notification_events WHERE recipient_id"
      },
      {
        "name": "adminNotifications",
        "value": "await db.query(\"SELECT type FROM notification_events WHERE recipient_id"
      },
      {
        "name": "permissionSource",
        "value": "fs.readFileSync(new URL('../server/routes/notifications.js',import.meta.url),'utf8')"
      },
      {
        "name": "frontend",
        "value": "fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')"
      }
    ]
  },
  {
    "path": "test/panda-chat-launcher.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "app",
        "value": "readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "home",
        "value": "readFileSync(new URL('../src/pages/HomePage.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "styles",
        "value": "readFileSync(new URL('../src/index.css',import.meta.url),'utf8')"
      },
      {
        "name": "gif",
        "value": "readFileSync(new URL('../public/images/panda-chatbot.gif',import.meta.url))"
      },
      {
        "name": "showChat",
        "value": "!standalone \\|\\| canChatInWorkspace/)"
      }
    ]
  },
  {
    "path": "test/passwords.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "password",
        "value": "'A-long-temporary-password-42!'"
      },
      {
        "name": "first",
        "value": "await hashPassword(password)"
      },
      {
        "name": "second",
        "value": "await hashPassword(password)"
      }
    ]
  },
  {
    "path": "test/permissions.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "student",
        "value": "{ role:'student',permissions:[PERMISSIONS.SUPER_ADMIN,PERMISSIONS.MANAGE_STUDENTS] }"
      },
      {
        "name": "admin",
        "value": "{ role:'admin',permissions:[PERMISSIONS.MANAGE_STUDENTS,'content:*'] }"
      },
      {
        "name": "admin",
        "value": "{ role:'admin',permissions:[PERMISSIONS.SUPER_ADMIN] }"
      }
    ]
  },
  {
    "path": "test/pg-backup-restore.test.js",
    "envVars": [
      "NODE_ENV",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "NODE_ENV",
      "ALLOW_PRODUCTION_RESTORE",
      "NODE_ENV",
      "NODE_ENV"
    ],
    "constants": [
      {
        "name": "tempDir",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'pg-backup-test-'))"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "backupResult",
        "value": "await backupDatabase(tempDir)"
      },
      {
        "name": "countEmpty",
        "value": "await queryOne('SELECT count(*)::int as count FROM users')"
      },
      {
        "name": "restoreResult",
        "value": "await restoreDatabase(backupResult.filePath)"
      },
      {
        "name": "userRow",
        "value": "await queryOne('SELECT * FROM users WHERE id"
      },
      {
        "name": "profileRow",
        "value": "await queryOne('SELECT * FROM student_profiles WHERE user_id"
      },
      {
        "name": "failUser",
        "value": "await queryOne('SELECT * FROM users WHERE id"
      },
      {
        "name": "fakeUploadDir",
        "value": "path.join(tempDir, 'fake-uploads')"
      },
      {
        "name": "mediaBackup",
        "value": "backupMedia(fakeUploadDir, path.join(tempDir, 'media-backups'))"
      },
      {
        "name": "mediaRestore",
        "value": "restoreMedia(mediaBackup.mediaBackupDir, fakeUploadDir)"
      }
    ]
  },
  {
    "path": "test/pg-data-migration.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "here",
        "value": "path.dirname(fileURLToPath(import.meta.url))"
      },
      {
        "name": "schemaSql",
        "value": "fs.readFileSync(path.join(here, '../server/migrations/pg/001_initial_schema.sql'), 'utf8')"
      },
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'ai-club-pg-migrate-'))"
      },
      {
        "name": "sqlitePath",
        "value": "path.join(root, 'synthetic.db')"
      },
      {
        "name": "sqlite",
        "value": "new Database(sqlitePath)"
      },
      {
        "name": "nowIso",
        "value": "new Date().toISOString()"
      },
      {
        "name": "pg",
        "value": "new PGlite()"
      },
      {
        "name": "srcDb",
        "value": "new Database(sqlitePath, { readonly: true })"
      },
      {
        "name": "users",
        "value": "srcDb.prepare('SELECT * FROM users').all()"
      },
      {
        "name": "profiles",
        "value": "srcDb.prepare('SELECT * FROM student_profiles').all()"
      },
      {
        "name": "skills",
        "value": "srcDb.prepare('SELECT * FROM profile_skills').all()"
      },
      {
        "name": "banks",
        "value": "srcDb.prepare('SELECT * FROM assessment_banks').all()"
      },
      {
        "name": "questions",
        "value": "srcDb.prepare('SELECT * FROM assessment_bank_questions').all()"
      },
      {
        "name": "assessments",
        "value": "srcDb.prepare('SELECT * FROM assessments').all()"
      },
      {
        "name": "posts",
        "value": "srcDb.prepare('SELECT * FROM community_posts').all()"
      },
      {
        "name": "comments",
        "value": "srcDb.prepare('SELECT * FROM community_comments').all()"
      },
      {
        "name": "pgUsers",
        "value": "await pg.query('SELECT count(*)::int as count FROM users')"
      },
      {
        "name": "adminUser",
        "value": "(await pg.query(`SELECT * FROM users WHERE member_id"
      },
      {
        "name": "studentUser",
        "value": "(await pg.query(`SELECT * FROM users WHERE member_id"
      },
      {
        "name": "pgSkills",
        "value": "(await pg.query(`SELECT skill_name FROM profile_skills WHERE user_id"
      },
      {
        "name": "pgAssessment",
        "value": "(await pg.query(`SELECT * FROM assessments WHERE id"
      },
      {
        "name": "pgComment",
        "value": "(await pg.query(`SELECT * FROM community_comments WHERE id"
      }
    ]
  },
  {
    "path": "test/pg-migration-readiness.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "database",
        "value": "await PGlite.create()"
      },
      {
        "name": "migrations",
        "value": "loadPostgresMigrations()"
      },
      {
        "name": "before",
        "value": "(await database.query('SELECT * FROM schema_migrations ORDER BY version')).rows"
      }
    ]
  },
  {
    "path": "test/pg-schema-verify.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "here",
        "value": "path.dirname(fileURLToPath(import.meta.url))"
      },
      {
        "name": "schemaSql",
        "value": "fs.readFileSync(path.join(here, '../server/migrations/pg/001_initial_schema.sql'), 'utf8')"
      },
      {
        "name": "pg",
        "value": "new PGlite()"
      },
      {
        "name": "tablesRes",
        "value": "await pg.query(`"
      },
      {
        "name": "tables",
        "value": "tablesRes.rows.map(r"
      },
      {
        "name": "expectedTables",
        "value": "["
      },
      {
        "name": "userRes",
        "value": "await pg.query(`SELECT permissions, must_change_password FROM users WHERE id"
      }
    ]
  },
  {
    "path": "test/portable-demo.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "root",
        "value": "new URL('../',import.meta.url)"
      },
      {
        "name": "source",
        "value": "readFileSync(new URL('server/scripts/portable-demo.js',root),'utf8')"
      },
      {
        "name": "scripts",
        "value": "JSON.parse(readFileSync(new URL('package.json',root),'utf8')).scripts"
      }
    ]
  },
  {
    "path": "test/public-auth-navigation.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "navbar",
        "value": "fs.readFileSync(new URL('../src/components/Navbar.jsx', import.meta.url), 'utf8')"
      },
      {
        "name": "loginPage",
        "value": "fs.readFileSync(new URL('../src/pages/LoginPage.jsx', import.meta.url), 'utf8')"
      },
      {
        "name": "app",
        "value": "fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')"
      },
      {
        "name": "banner",
        "value": "fs.readFileSync(new URL('../src/components/SiteAnnouncement.jsx', import.meta.url), 'utf8')"
      }
    ]
  },
  {
    "path": "test/seed-security.test.js",
    "envVars": [
      "NODE_ENV",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "BOOTSTRAP_ADMIN_PASSWORD",
      "BOOTSTRAP_STUDENT_PASSWORD",
      "BOOTSTRAP_ADMIN_PASSWORD"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'ai-club-seed-'))"
      },
      {
        "name": "countRes",
        "value": "await queryOne('SELECT count(*)::int as count FROM users')"
      },
      {
        "name": "admin",
        "value": "await queryOne(`SELECT member_id, role, permissions FROM users WHERE member_id ILIKE 'ADMIN-01'`)"
      },
      {
        "name": "perms",
        "value": "typeof admin.permissions"
      },
      {
        "name": "studentCount",
        "value": "await queryOne(`SELECT count(*)::int as count FROM users WHERE role"
      }
    ]
  },
  {
    "path": "test/student-assessment-upgrade.integration.test.js",
    "envVars": [
      "NODE_ENV",
      "TEST_DATABASE_URL",
      "AI_CLUB_ISOLATED_TEST",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "ALLOWED_ORIGINS"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-assessment-'))"
      },
      {
        "name": "isolatedUrl",
        "value": "new URL(process.env.TEST_DATABASE_URL || 'http://invalid')"
      },
      {
        "name": "password",
        "value": "randomBytes(24).toString('base64url')"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "pair",
        "value": "value.split('"
      },
      {
        "name": "headers",
        "value": "{cookie:this.cookieHeader(),origin:'http://localhost:5174'}"
      },
      {
        "name": "response",
        "value": "await fetch(base+route,{method,headers,...(form?{body:form}:body"
      },
      {
        "name": "type",
        "value": "response.headers.get('content-type')||''"
      },
      {
        "name": "data",
        "value": "type.includes('json')?await response.json():await response.arrayBuffer()"
      },
      {
        "name": "result",
        "value": "await this.request(base,'/api/auth/login',{method:'POST',body:{identifier,password}})"
      },
      {
        "name": "admin",
        "value": "new Client(),student"
      },
      {
        "name": "bankPath",
        "value": "'/api/assessments/admin/banks'"
      },
      {
        "name": "adminPath",
        "value": "'/api/assessments/admin'"
      },
      {
        "name": "studentPath",
        "value": "'/api/assessments/student'"
      },
      {
        "name": "server",
        "value": "createApp().listen(0,'127.0.0.1')"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:'+server.address().port"
      },
      {
        "name": "bankId",
        "value": "result.data.id"
      },
      {
        "name": "questionA",
        "value": "{kind:'mcq',prompt:'What does AI mean?',options:['Artificial Intelligence','A','B','C'],correctOption:0,points:2,language:'',externalUrl:'',difficulty:'MEDIUM'}"
      },
      {
        "name": "questionB",
        "value": "{kind:'mcq',prompt:'Which is Python?',options:['A snake only','A language','A browser','A laptop'],correctOption:1,points:2,language:'',externalUrl:'',difficulty:'MEDIUM'}"
      },
      {
        "name": "workbook",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "sheet",
        "value": "workbook.addWorksheet('Questions')"
      },
      {
        "name": "form",
        "value": "new FormData()"
      },
      {
        "name": "csvForm",
        "value": "new FormData()"
      },
      {
        "name": "csvPreview",
        "value": "await admin.request(base,bankPath+'/'+bankId+'/import-preview',{method:'POST',form:csvForm})"
      },
      {
        "name": "invalidCsv",
        "value": "new FormData()"
      },
      {
        "name": "invalidCsvPreview",
        "value": "await admin.request(base,bankPath+'/'+bankId+'/import-preview',{method:'POST',form:invalidCsv})"
      },
      {
        "name": "pending",
        "value": "(await admin.request(base,bankPath+'/'+bankId+'/questions?reviewStatus"
      },
      {
        "name": "reviewId",
        "value": "questions.find(q"
      },
      {
        "name": "approved",
        "value": "(await admin.request(base,bankPath+'/'+bankId+'/approved-questions')).data.items"
      },
      {
        "name": "invalid",
        "value": "{...assessmentBody(bankId),pointsMode:'custom',totalPoints:4}"
      },
      {
        "name": "invalidDraft",
        "value": "await admin.request(base,adminPath,data(invalid))"
      },
      {
        "name": "assessmentId",
        "value": "result.data.id"
      },
      {
        "name": "snapshot",
        "value": "(await admin.request(base,adminPath+'/'+assessmentId)).data.questions"
      },
      {
        "name": "attemptId",
        "value": "result.data.attempt.id"
      },
      {
        "name": "codingBank",
        "value": "result.data.id"
      },
      {
        "name": "codeAssessment",
        "value": "result.data.id"
      },
      {
        "name": "started",
        "value": "await student.request(base,studentPath+'/'+codeAssessment+'/start',{method:'POST'})"
      },
      {
        "name": "codeAttempt",
        "value": "started.data.attempt.id"
      },
      {
        "name": "codeQuestion",
        "value": "(await student.request(base,studentPath+'/attempts/'+codeAttempt)).data.questions[0]"
      },
      {
        "name": "options",
        "value": "await admin.request(base,adminPath+'/assignment-options')"
      },
      {
        "name": "make",
        "value": "async(assignment,extra"
      },
      {
        "name": "result",
        "value": "await admin.request(base,adminPath,data({...assessmentBody(bankId),eligibilityYear:null,assignment,...extra}))"
      },
      {
        "name": "publish",
        "value": "async id"
      },
      {
        "name": "canSee",
        "value": "async(client,id)"
      },
      {
        "name": "roster",
        "value": "async id"
      },
      {
        "name": "one",
        "value": "await make({mode:'selected',studentIds:['student-other','student-other']},{category:'AI',difficulty:'hard'})"
      },
      {
        "name": "oneAttempt",
        "value": "(await other.request(base,studentPath+'/'+one+'/start',{method:'POST'})).data.attempt.id"
      },
      {
        "name": "many",
        "value": "await make({mode:'selected',studentIds:['student','student-other']})"
      },
      {
        "name": "department",
        "value": "await make({mode:'filters',department:'AI',academicYear:2})"
      },
      {
        "name": "group",
        "value": "(await admin.request(base,adminPath+'/student-groups',data({name:'QA Batch',batch:'2026',studentIds:['student-other']}))).data.id"
      },
      {
        "name": "batch",
        "value": "await make({mode:'filters',batch:'2026',groupIds:[group]})"
      },
      {
        "name": "all",
        "value": "await make({mode:'all'},{startAt:new Date(Date.now()+3600000).toISOString()})"
      },
      {
        "name": "ended",
        "value": "await make({mode:'all'},{endAt:new Date(Date.now()-3600000).toISOString()})"
      },
      {
        "name": "randomBank",
        "value": "(await admin.request(base,bankPath,data({title:'Randomized snapshot bank'}))).data.id"
      },
      {
        "name": "randomQuestions",
        "value": "[]"
      },
      {
        "name": "q",
        "value": "{kind:'mcq',prompt:`${difficulty} graph question ${i+1}`,options:[`Correct ${difficulty} ${i+1}`,'Distractor B','Distractor C','Distractor D'],correctOption:0,points,difficulty,subject:'Algorithms',topic:'Graphs',explanation:'The first option is correct.'}"
      },
      {
        "name": "created",
        "value": "await admin.request(base,bankPath+'/'+randomBank+'/questions',data(q))"
      },
      {
        "name": "randomAssessment",
        "value": "await make({mode:'selected',studentIds:['student','student-other']},{kind:'mcq',bankId:randomBank,questionCount:3,easyCount:1,mediumCount:1,hardCount:1,questionIds:randomQuestions.map(q"
      },
      {
        "name": "randomAttempt",
        "value": "(await student.request(base,studentPath+'/'+randomAssessment+'/start',{method:'POST'})).data.attempt.id"
      },
      {
        "name": "otherRandomAttempt",
        "value": "(await other.request(base,studentPath+'/'+randomAssessment+'/start',{method:'POST'})).data.attempt.id"
      },
      {
        "name": "firstRandom",
        "value": "(await student.request(base,studentPath+'/attempts/'+randomAttempt)).data"
      },
      {
        "name": "secondRandom",
        "value": "(await other.request(base,studentPath+'/attempts/'+otherRandomAttempt)).data"
      },
      {
        "name": "distribution",
        "value": "questions"
      },
      {
        "name": "frozenSet",
        "value": "firstRandom.questions.map(q"
      },
      {
        "name": "refreshed",
        "value": "(await student.request(base,studentPath+'/attempts/'+randomAttempt)).data"
      },
      {
        "name": "randomAdminReview",
        "value": "await admin.request(base,adminPath+'/attempts/'+randomAttempt)"
      },
      {
        "name": "assignedQuestion",
        "value": "randomAdminReview.data.questions[0],source"
      },
      {
        "name": "changed",
        "value": "{...source,prompt:'Edited after the student attempt was assigned'}"
      },
      {
        "name": "historicalReview",
        "value": "await admin.request(base,adminPath+'/attempts/'+randomAttempt)"
      },
      {
        "name": "immediateResult",
        "value": "await student.request(base,studentPath+'/attempts/'+randomAttempt+'/results')"
      },
      {
        "name": "bad",
        "value": "await admin.request(base,adminPath,data({...assessmentBody(bankId),assignment:{mode:'selected',studentIds:['unknown']}}))"
      },
      {
        "name": "removable",
        "value": "await make({mode:'all'})"
      },
      {
        "name": "mixBank",
        "value": "(await admin.request(base,bankPath,data({title:'Mixed QA bank'}))).data.id"
      },
      {
        "name": "mixQuestions",
        "value": "["
      },
      {
        "name": "mixIds",
        "value": "[]"
      },
      {
        "name": "r",
        "value": "await admin.request(base,bankPath+'/'+mixBank+'/questions',data(q))"
      },
      {
        "name": "mix",
        "value": "await make({mode:'selected',studentIds:['student']},{kind:'mixed',bankId:mixBank,questionCount:6,easyCount:1,mediumCount:3,hardCount:2,questionIds:mixIds,allowBackward:true,pointsMode:'custom',totalPoints:18,negativeMarkingEnabled:true})"
      },
      {
        "name": "startedMix",
        "value": "await student.request(base,studentPath+'/'+mix+'/start',{method:'POST'})"
      },
      {
        "name": "mixAttempt",
        "value": "startedMix.data.attempt.id"
      },
      {
        "name": "mixView",
        "value": "(await student.request(base,studentPath+'/attempts/'+mixAttempt)).data"
      },
      {
        "name": "responses",
        "value": "[{selectedOption:1},{selectedOptions:[2,0]},{selectedOption:1},{codeAnswer:' machine   learning '},{codeAnswer:'Written explanation'},{codeAnswer:'print(1)'}]"
      },
      {
        "name": "r",
        "value": "await student.request(base,studentPath+'/attempts/'+mixAttempt+'/answers/'+mixView.questions[i].id,{method:'PUT',body:responses[i]})"
      },
      {
        "name": "reviewMix",
        "value": "(await admin.request(base,adminPath+'/attempts/'+mixAttempt)).data"
      },
      {
        "name": "duplicate",
        "value": "(await admin.request(base,adminPath+'/'+mix+'/duplicate',{method:'POST'}))"
      },
      {
        "name": "copyId",
        "value": "duplicate.data.id"
      },
      {
        "name": "copyDetails",
        "value": "(await admin.request(base,adminPath+'/'+copyId)).data.assessment"
      },
      {
        "name": "detail",
        "value": "await student.request(base,studentPath+'/'+copyId+'/instructions')"
      },
      {
        "name": "s3start",
        "value": "await student.request(base,studentPath+'/'+copyId+'/start',{method:'POST'})"
      },
      {
        "name": "s3id",
        "value": "s3start.data.attempt.id"
      },
      {
        "name": "duplicateStart",
        "value": "await student.request(base,studentPath+'/'+copyId+'/start',{method:'POST'})"
      },
      {
        "name": "s3view",
        "value": "(await student.request(base,studentPath+'/attempts/'+s3id)).data"
      },
      {
        "name": "qid",
        "value": "s3view.questions[0].id"
      },
      {
        "name": "savePath",
        "value": "studentPath+'/attempts/'+s3id+'/answers/'+qid"
      },
      {
        "name": "recovery",
        "value": "(await student.request(base,studentPath+'/attempts/'+s3id)).data"
      },
      {
        "name": "cleared",
        "value": "(await student.request(base,studentPath+'/attempts/'+s3id)).data"
      },
      {
        "name": "expiry",
        "value": "new Date(Date.now()-1000).toISOString()"
      },
      {
        "name": "settled",
        "value": "(await student.request(base,studentPath+'/attempts/'+s3id+'/status')).data.attempt"
      },
      {
        "name": "published",
        "value": "await student.request(base,studentPath+'/attempts/'+mixAttempt+'/results')"
      },
      {
        "name": "reviewRoute",
        "value": "adminPath+'/attempts/'+s3id+'/evaluation'"
      },
      {
        "name": "review",
        "value": "await admin.request(base,adminPath+'/attempts/'+s3id)"
      },
      {
        "name": "baseGrades",
        "value": "review.data.questions.map(q"
      },
      {
        "name": "save",
        "value": "(client,body)"
      },
      {
        "name": "first",
        "value": "{version:review.data.attempt.evaluation_version,complete:false,feedback:'Private draft feedback',reason:'',questions:baseGrades}"
      },
      {
        "name": "grades",
        "value": "baseGrades.map((q,i)"
      },
      {
        "name": "second",
        "value": "{version:first.version+1,complete:true,feedback:'Final individual feedback',reason:'Short answer reviewed manually',questions:grades}"
      },
      {
        "name": "finished",
        "value": "await save(admin,second)"
      },
      {
        "name": "correction",
        "value": "{...second,version:second.version+1,complete:false,feedback:'Corrected feedback',reason:'Rubric correction',questions:grades.map((q,i)"
      },
      {
        "name": "history",
        "value": "(await admin.request(base,adminPath+'/attempts/'+s3id)).data.history"
      },
      {
        "name": "permissions",
        "value": "statement('UPDATE users SET permissions"
      },
      {
        "name": "overview",
        "value": "await admin.request(base,adminPath+'/review?search"
      },
      {
        "name": "personal",
        "value": "await admin.request(base,adminPath+'/review/student/student')"
      },
      {
        "name": "exportResult",
        "value": "await admin.request(base,adminPath+'/review/export?assessment"
      },
      {
        "name": "exported",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "attemptCsv",
        "value": "await admin.request(base,adminPath+'/attempts/'+s3id+'/export?format"
      },
      {
        "name": "allCsv",
        "value": "await admin.request(base,adminPath+'/review/export?assessment"
      },
      {
        "name": "allPdf",
        "value": "await admin.request(base,adminPath+'/review/export?assessment"
      }
    ]
  },
  {
    "path": "test/student-import.integration.test.js",
    "envVars": [
      "NODE_ENV",
      "TEST_DATABASE_URL",
      "AI_CLUB_ISOLATED_TEST",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "UPLOAD_DIR",
      "ALLOWED_ORIGINS"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-student-import-'))"
      },
      {
        "name": "isolatedUrl",
        "value": "new URL(process.env.TEST_DATABASE_URL || 'http://invalid')"
      },
      {
        "name": "adminPass",
        "value": "randomBytes(24).toString('base64url')"
      },
      {
        "name": "fixtureName",
        "value": "'QA'+randomBytes(5).toString('hex')"
      },
      {
        "name": "manualName",
        "value": "'QB'+randomBytes(5).toString('hex')"
      },
      {
        "name": "shortNew",
        "value": "randomBytes(4).toString('hex')"
      },
      {
        "name": "strongNew",
        "value": "randomBytes(24).toString('base64url')"
      },
      {
        "name": "headers",
        "value": "{cookie:[...this.cookies].map(([k,v])"
      },
      {
        "name": "r",
        "value": "await fetch(base+route,{method,headers,body})"
      },
      {
        "name": "pair",
        "value": "c.split('"
      },
      {
        "name": "endpoint",
        "value": "'/api/admin/students/import/'"
      },
      {
        "name": "csvHeader",
        "value": "'Student Name,Register Number,Email ID,Department,Academic Year\\n'"
      },
      {
        "name": "form",
        "value": "new FormData()"
      },
      {
        "name": "csv",
        "value": "rows"
      },
      {
        "name": "count",
        "value": "async()"
      },
      {
        "name": "server",
        "value": "createApp().listen(0,'127.0.0.1')"
      },
      {
        "name": "base",
        "value": "'http://127.0.0.1:'+server.address().port"
      },
      {
        "name": "admin",
        "value": "new Client(),limited"
      },
      {
        "name": "template",
        "value": "await admin.request(base,'/api/admin/students/import-template')"
      },
      {
        "name": "templateBook",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "credentials",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "record",
        "value": "await queryOne('SELECT * FROM users WHERE member_id"
      },
      {
        "name": "book",
        "value": "new ExcelJS.Workbook()"
      },
      {
        "name": "sheet",
        "value": "book.addWorksheet('Students')"
      }
    ]
  },
  {
    "path": "test/student-notification-navigation.test.js",
    "envVars": [],
    "constants": [
      {
        "name": "shell",
        "value": "fs.readFileSync(new URL('../src/components/DashboardShell.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "app",
        "value": "fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "page",
        "value": "fs.readFileSync(new URL('../src/pages/NotificationsPage.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "css",
        "value": "fs.readFileSync(new URL('../src/components/Dashboard.css',import.meta.url),'utf8')"
      },
      {
        "name": "notifications",
        "value": "fs.readFileSync(new URL('../src/lib/useNotifications.js',import.meta.url),'utf8')"
      },
      {
        "name": "achievementsPage",
        "value": "fs.readFileSync(new URL('../src/pages/StudentAchievementsPage.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "studentGalleryPage",
        "value": "fs.readFileSync(new URL('../src/pages/StudentGalleryPage.jsx',import.meta.url),'utf8')"
      },
      {
        "name": "student",
        "value": "shell.match(/student:\\[(.*?)\\],\\s*admin:/s)?.[1]"
      }
    ]
  },
  {
    "path": "test/unified-login.integration.test.js",
    "envVars": [
      "NODE_ENV",
      "DATABASE_URL",
      "TEST_DATABASE_URL",
      "MIGRATION_BACKUP_DIR",
      "UPLOAD_DIR",
      "ALLOWED_ORIGINS"
    ],
    "constants": [
      {
        "name": "root",
        "value": "fs.mkdtempSync(path.join(os.tmpdir(), 'ai-club-unified-login-'))"
      },
      {
        "name": "password",
        "value": "'Unified-integration-password-42!'"
      },
      {
        "name": "passwordHash",
        "value": "await hashPassword(password)"
      },
      {
        "name": "time",
        "value": "now()"
      },
      {
        "name": "method",
        "value": "options.method || (body ? 'POST' : 'GET')"
      },
      {
        "name": "headers",
        "value": "{"
      },
      {
        "name": "response",
        "value": "await fetch(base + route, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })"
      },
      {
        "name": "index",
        "value": "pair.indexOf('"
      },
      {
        "name": "data",
        "value": "response.status"
      },
      {
        "name": "server",
        "value": "createApp().listen(0, '127.0.0.1')"
      },
      {
        "name": "base",
        "value": "`http://127.0.0.1:${server.address().port}`"
      },
      {
        "name": "login",
        "value": "(client, identifier, extra"
      },
      {
        "name": "anonymous",
        "value": "new Client()"
      },
      {
        "name": "student",
        "value": "new Client()"
      },
      {
        "name": "sessionCookie",
        "value": "result.response.headers.getSetCookie().find(cookie"
      },
      {
        "name": "stale",
        "value": "new Client()"
      },
      {
        "name": "admin",
        "value": "new Client()"
      },
      {
        "name": "refreshedBrowser",
        "value": "new Client()"
      },
      {
        "name": "invalidEmail",
        "value": "await login(anonymous, 'student@example.edu')"
      },
      {
        "name": "temporary",
        "value": "new Client()"
      },
      {
        "name": "previousSession",
        "value": "new Client()"
      }
    ]
  },
  {
    "path": "ui.test.js",
    "envVars": [],
    "constants": []
  },
  {
    "path": "vercel.json",
    "envVars": [],
    "constants": []
  },
  {
    "path": "vite.config.js",
    "envVars": [],
    "constants": [
      {
        "name": "env",
        "value": "loadEnv(mode, process.cwd(), '')"
      },
      {
        "name": "webPort",
        "value": "Number(env.VITE_WEB_PORT || 5174)"
      },
      {
        "name": "apiPort",
        "value": "Number(env.VITE_API_PORT || 3002)"
      }
    ]
  }
]