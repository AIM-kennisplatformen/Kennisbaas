import { TypeDBHttpDriver, isApiErrorResponse } from 'typedb-driver-http';

// Global variable to store the driver instance
let driver = null;

/**
 * Connect to the database
 * @param {string} address - Database address (default: http://localhost:1728)
 * @param {string} username - Username (default: admin)
 * @param {string} password - Password (default: password)
 * @returns {Promise<object>} - Connection result with success status and driver instance
 */
export async function connect(address = 'http://localhost:1728', username = 'admin', password = 'password') {
  try {
    if (driver) {
      console.log('Database already connected');
      return { success: true, driver, message: 'Already connected' };
    }

    driver = new TypeDBHttpDriver({
      addresses: [address],
      username: username,
      password: password,
    });
    
    // Test the connection by getting databases
    const databasesRes = await driver.getDatabases();
    if (isApiErrorResponse(databasesRes)) {
      throw new Error(`Failed to connect: ${databasesRes.err.message}`);
    }
    
    console.log('Successfully connected to database at:', address);
    
    return {
      success: true,
      driver,
      message: `Connected to database at ${address}`
    };
  } catch (error) {
    console.error('Failed to connect to database:', error);
    driver = null;
    return {
      success: false,
      driver: null,
      message: `Connection failed: ${error.message}`
    };
  }
}

/**
 * Disconnect from the database
 * @returns {object} - Disconnection result with success status
 */
export function disconnect() {
  try {
    if (!driver) {
      console.log('No active database connection');
      return { success: true, message: 'No active connection to disconnect' };
    }

    // TypeDBHttpDriver doesn't have a close method like other drivers
    driver = null;
    console.log('Successfully disconnected from database');
    
    return {
      success: true,
      message: 'Successfully disconnected from database'
    };
  } catch (error) {
    console.error('Failed to disconnect from database:', error);
    return {
      success: false,
      message: `Disconnection failed: ${error.message}`
    };
  }
}

/**
 * Execute a read query on the database
 * @param {string} databaseName - Name of the database to query
 * @param {string} query - TypeQL query string to execute
 * @returns {Promise<object>} - Query result with success status and data
 */
export async function executeReadQuery(databaseName, query) {
  try {
    if (!driver) {
      throw new Error('No database connection. Please connect first.');
    }

    // Use oneShotQuery method like in the authoritative example
    const queryRes = await driver.oneShotQuery(query, false, databaseName, 'read');
    
    if (isApiErrorResponse(queryRes)) {
      throw new Error(`Query failed: ${queryRes.err.message}`);
    }
    
    let results = [];
    let count = 0;
    
    // Handle different response types based on the authoritative example
    if (queryRes.ok.answerType === 'conceptRows') {
      results = queryRes.ok.answers || [];
      count = results.length;
    } else if (queryRes.ok.answerType === 'conceptDocuments') {
      results = queryRes.ok.answers || [];
      count = results.length;
    } else {
      // Handle other answer types
      results = queryRes.ok.answers || [];
      count = results.length;
    }
    
    console.log(`Query executed successfully. Retrieved ${count} results.`);
    
    return {
      success: true,
      data: results,
      count: count,
      answerType: queryRes.ok.answerType,
      message: `Query executed successfully. Retrieved ${count} results.`
    };
  } catch (error) {
    console.error('Failed to execute read query:', error);
    return {
      success: false,
      data: null,
      count: 0,
      answerType: null,
      message: `Query execution failed: ${error.message}`
    };
  }
}

/**
 * Get the current connection status
 * @returns {boolean} - True if connected, false otherwise
 */
export function isConnected() {
  return driver !== null;
}

/**
 * Get the current driver instance
 * @returns {object|null} - The current driver instance or null if not connected
 */
export function getDriver() {
  return driver;
}