// The phone and Windows runtimes include node:sqlite. The web development server
// continues to use better-sqlite3. This adapter implements the synchronous subset
// used by both builds, including nested transactions for snapshot operations.
const { DatabaseSync } = require('node:sqlite')

function sql(fn) {
  try {
    return fn()
  } catch (error) {
    if (error.code === 'ERR_SQLITE_ERROR') {
      if (error.errcode === 2067 || error.errcode === 1555) error.code = 'SQLITE_CONSTRAINT_UNIQUE'
      else if ((error.errcode & 255) === 19) error.code = 'SQLITE_CONSTRAINT'
      else error.code = 'SQLITE_ERROR'
    }
    throw error
  }
}

class Query {
  constructor(stmt) {
    this.stmt = stmt
    this.first = false
  }
  pluck(enabled = true) {
    this.first = enabled
    return this
  }
  value(row) {
    if (row === undefined) return undefined
    return this.first ? Object.values(row)[0] : { ...row }
  }
  get(...args) {
    return sql(() => this.value(this.stmt.get(...args)))
  }
  all(...args) {
    return sql(() => this.stmt.all(...args).map((r) => this.value(r)))
  }
  run(...args) {
    return sql(() => this.stmt.run(...args))
  }
}

module.exports = class Database {
  constructor(name) {
    this.name = name
    this.db = new DatabaseSync(name, { enableDoubleQuotedStringLiterals: false })
    this.depth = 0
    this.open = true
  }
  exec(source) {
    sql(() => this.db.exec(source))
    return this
  }
  prepare(source) {
    return new Query(sql(() => this.db.prepare(source)))
  }
  pragma(source, options) {
    const stmt = this.prepare('PRAGMA ' + source)
    return options?.simple ? stmt.pluck().get() : stmt.all()
  }
  transaction(fn) {
    const immediate = (...args) => {
      const savepoint = 'nested_' + this.depth
      const nested = this.depth !== 0
      this.exec(nested ? 'SAVEPOINT ' + savepoint : 'BEGIN IMMEDIATE')
      this.depth++
      try {
        const result = fn(...args)
        this.exec(nested ? 'RELEASE ' + savepoint : 'COMMIT')
        return result
      } catch (error) {
        if (this.db.isTransaction !== false)
          this.exec(nested ? 'ROLLBACK TO ' + savepoint + '; RELEASE ' + savepoint : 'ROLLBACK')
        throw error
      } finally {
        this.depth--
      }
    }
    return Object.assign(immediate, { immediate })
  }
  close() {
    this.db.close()
    this.open = false
  }
}
