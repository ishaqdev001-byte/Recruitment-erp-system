import path from "node:path"

import { createRequire } from "node:module"

import { Client as FtpClient } from "basic-ftp"

import { createClient } from "@supabase/supabase-js"

const projectRequire = createRequire(import.meta.url)

const nextRequire = createRequire(projectRequire.resolve("next/package.json"))

const { loadEnvConfig } = nextRequire("@next/env")

loadEnvConfig(process.cwd())

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

const host = process.env.INTERSERVER_STORAGE_HOST

const port = Number(process.env.INTERSERVER_STORAGE_PORT || "21")

const username = process.env.INTERSERVER_STORAGE_USERNAME

const password = process.env.INTERSERVER_STORAGE_PASSWORD

const basePath = process.env.INTERSERVER_STORAGE_BASE_PATH

if (
  !supabaseUrl ||
  !serviceRoleKey ||
  !host ||
  !username ||
  !password ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535 ||
  !basePath ||
  !path.posix.isAbsolute(basePath) ||
  basePath.split("/").includes("..")
) {
  throw new Error(
    "Supabase and InterServer FTP environment variables are required.",
  )
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const ftp = new FtpClient(15_000)

const storageRoot = path.posix.resolve(basePath)

const companyRoot = path.posix.resolve(storageRoot, "company")

const dryRun = process.argv.includes("--dry-run")

async function loadCompanies() {
  const companies = []

  let offset = 0

  const pageSize = 500

  while (true) {
    const { data, error } = await supabase
      .from("companies")

      .select("id, storage_folder_name")

      .order("id")

      .range(offset, offset + pageSize - 1)

    if (error) throw error

    if (!data?.length) break

    companies.push(...data)

    offset += data.length

    if (data.length < pageSize) break
  }

  return companies
}

try {
  const companies = await loadCompanies()

  for (const company of companies) {
    if (
      typeof company.storage_folder_name !== "string" ||
      !new RegExp(`^[a-z0-9]+(?:-[a-z0-9]+)*--${company.id}$`, "i").test(
        company.storage_folder_name,
      )
    ) {
      throw new Error("Company FTP directory mapping is missing or invalid.")
    }
  }

  await ftp.access({ host, port, user: username, password, secure: false })

  await ftp.ensureDir(companyRoot)

  const entries = await ftp.list(companyRoot)

  const directories = new Set(
    entries
      .filter((entry) => entry.isDirectory)
      .map((entry) => entry.name.toLowerCase()),
  )

  const moves = []

  let conflicts = 0

  let alreadyRenamed = 0

  let withoutStorage = 0

  for (const company of companies) {
    const oldName = company.id.toLowerCase()

    const newName = company.storage_folder_name

    const oldExists = directories.has(oldName)

    const newExists = directories.has(newName.toLowerCase())

    if (oldExists && newExists) {
      conflicts += 1
    } else if (oldExists) {
      moves.push({ oldName, newName })
    } else if (newExists) {
      alreadyRenamed += 1
    } else {
      withoutStorage += 1
    }
  }

  if (conflicts > 0) {
    throw new Error(
      `Found ${conflicts} companies with both old and new storage directories; no directories were renamed.`,
    )
  }

  if (!dryRun) {
    for (const move of moves) {
      await ftp.rename(
        path.posix.resolve(companyRoot, move.oldName),

        path.posix.resolve(companyRoot, move.newName),
      )
    }
  }

  console.info(
    `${
      dryRun ? "Would rename" : "Renamed"
    } ${moves.length} company storage directories; ${alreadyRenamed} were already renamed and ${withoutStorage} had no existing storage.`,
  )
} finally {
  ftp.close()
}
